/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Pure offline validator and dynamic KeyHunt BSGS command builder for
 * compressed secp256k1 public keys and Bitcoin puzzle keyspace ranges.
 * SECURITY: runs 100% client-side; never touches the network or storage.
 */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import type { PuzzleInfo } from "./types";
import { PUZZLES, getPuzzle } from "./puzzles";
import { validateAddress } from "./address";
import { base58checkDecode, base58checkEncode, bytesToHex, concat, hash160, hexToBytes } from "./util";

export type BsgsDiagnosticSeverity = "error" | "warning";

export type BsgsErrorCode =
  | "empty_input"
  | "has_0x_prefix"
  | "whitespace_in_key"
  | "bitcoin_address"
  | "wif_private_key"
  | "hash160_input"
  | "xonly_or_private_key"
  | "uncompressed_pubkey"
  | "non_hex_characters"
  | "wrong_length"
  | "invalid_prefix"
  | "invalid_curve_point"
  | "duplicate_key"
  | "hash160_only_puzzle"
  | "puzzle_pubkey_mismatch"
  | "custom_key_for_puzzle_range"
  | "conflicting_puzzle_ranges";

export type BsgsFixAction =
  | { type: "replace_line"; line: number; value: string; label: string }
  | { type: "deduplicate"; label: string }
  | { type: "select_puzzle"; puzzleNumber: number; label: string }
  | { type: "restore_puzzle_key"; puzzleNumber: number; label: string };

export interface BsgsDiagnostic {
  id: string;
  code: BsgsErrorCode;
  severity: BsgsDiagnosticSeverity;
  line: number | null;
  title: string;
  summary: string;
  explanations: string[];
  solutions: string[];
  fixes: BsgsFixAction[];
}

export interface BsgsParsedKey {
  line: number;
  raw: string;
  compressed: string;
  xOnly: string;
  hash160: string;
  derivedAddress: string;
  matchedPuzzle: PuzzleInfo | null;
}

export interface BsgsValidationResult {
  ok: boolean;
  hasErrors: boolean;
  hasWarnings: boolean;
  validKeys: BsgsParsedKey[];
  uniqueKeys: BsgsParsedKey[];
  detectedPuzzles: PuzzleInfo[];
  resolvedPuzzle: PuzzleInfo;
  diagnostics: BsgsDiagnostic[];
  fileName: string;
  fileContent: string;
  rangeStartHex: string;
  rangeEndHex: string;
  subRangeHex: string;
  kFactor: number;
  command: string;
}

export interface KangarooValidationResult {
  ok: boolean;
  hasErrors: boolean;
  hasWarnings: boolean;
  validKeys: BsgsParsedKey[];
  uniqueKeys: BsgsParsedKey[];
  detectedPuzzles: PuzzleInfo[];
  resolvedPuzzle: PuzzleInfo;
  diagnostics: BsgsDiagnostic[];
  inFileName: string;
  outFileName: string;
  inFileContent: string;
  rangeStartHex: string;
  rangeEndHex: string;
  dpBits: number;
  command: string;
}

const DEFAULT_BSGS_PUZZLE_NUMBER = 135;
const DEFAULT_KANGAROO_PUZZLE_NUMBER = 40;

/**
 * Suggested Distinguished Point (-d) zero-bit count for Pollard's Kangaroo
 * based on the target puzzle's bit length.
 */
export function suggestedKangarooDpBits(bits: number): number {
  if (bits <= 45) return 12;
  if (bits <= 65) return 15;
  if (bits <= 85) return 18;
  if (bits <= 110) return 22;
  if (bits <= 125) return 25;
  if (bits <= 135) return 28;
  return 30;
}

let cachedMaps: { byPubkey: Map<string, PuzzleInfo>; byAddress: Map<string, PuzzleInfo> } | null = null;
function getPuzzleMaps() {
  if (!cachedMaps) {
    const byPubkey = new Map<string, PuzzleInfo>();
    const byAddress = new Map<string, PuzzleInfo>();
    for (const p of PUZZLES) {
      byAddress.set(p.address, p);
      if (p.publicKeyHex) byPubkey.set(p.publicKeyHex.toLowerCase(), p);
    }
    cachedMaps = { byPubkey, byAddress };
  }
  return cachedMaps;
}

function trimHex(hex64: string): string {
  return hex64.replace(/^0+/, "") || "0";
}

function computeSubRangeHex(bits: number): string {
  // Range width is 2^(bits - 1). Keep -n strictly <= range width; for large puzzles use 0x100000000000 (2^44).
  if (bits >= 48) return "0x100000000000";
  const rangeBits = Math.max(0, bits - 1);
  const subBits = rangeBits <= 8 ? rangeBits : Math.max(8, rangeBits - 3);
  return "0x" + (1n << BigInt(subBits)).toString(16);
}

function isWifLike(s: string): boolean {
  if (!/^[5KL9c][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(s)) return false;
  const dec = base58checkDecode(s);
  if (!dec.ok) return false;
  const ver = dec.payload[0];
  return (ver === 0x80 || ver === 0xef) && (dec.payload.length === 33 || (dec.payload.length === 34 && dec.payload[33] === 0x01));
}

function isBitcoinAddressLike(s: string): boolean {
  if (/^(bitcoincash|ecash):[qp][0-9a-z]{30,}$/i.test(s)) return true;
  const v = validateAddress(s);
  if (v.valid) return true;
  if (v.network === "testnet" && v.type !== null && v.scriptPubKeyHex !== null) return true;
  return false;
}

function tryCompressedPoint(hex66: string): { ok: true; compressed: string; xOnly: string; h160: string; addr: string } | { ok: false } {
  try {
    const P = secp256k1.Point.fromBytes(hexToBytes(hex66));
    P.assertValidity();
    const c = P.toBytes(true);
    const h = hash160(c);
    return {
      ok: true,
      compressed: bytesToHex(c),
      xOnly: bytesToHex(c.slice(1)),
      h160: bytesToHex(h),
      addr: base58checkEncode(concat(new Uint8Array([0x00]), h)),
    };
  } catch {
    return { ok: false };
  }
}

type PubkeySolverMode = "bsgs" | "kangaroo";

interface CorePubkeyValidation {
  ok: boolean;
  hasErrors: boolean;
  hasWarnings: boolean;
  validKeys: BsgsParsedKey[];
  uniqueKeys: BsgsParsedKey[];
  detectedPuzzles: PuzzleInfo[];
  resolvedPuzzle: PuzzleInfo;
  diagnostics: BsgsDiagnostic[];
  isExactOfficialPuzzleKey: boolean;
  rangeStartHex: string;
  rangeEndHex: string;
}

function validatePubkeysCore(
  rawInput: string,
  targetPuzzleNumber: number,
  mode: PubkeySolverMode,
  defaultPuzzleNumber: number,
): CorePubkeyValidation {
  const { byPubkey: puzzleByPubkey, byAddress: puzzleByAddress } = getPuzzleMaps();
  const resolvedPuzzle = getPuzzle(targetPuzzleNumber) ?? getPuzzle(defaultPuzzleNumber)!;
  const solverName = mode === "kangaroo" ? "Kangaroo" : "KeyHunt BSGS";
  const shortSolver = mode === "kangaroo" ? "Kangaroo" : "KeyHunt";
  const inputFileRef = mode === "kangaroo" ? "in.txt file" : "-f file";
  const rangeFlag = mode === "kangaroo" ? "in.txt range" : "-r range";
  const fallbackPuzzle = resolvedPuzzle.publicKeyHex ? resolvedPuzzle.number : defaultPuzzleNumber;
  const lines = rawInput.split(/\r?\n/);
  const diagnostics: BsgsDiagnostic[] = [];
  const validKeys: BsgsParsedKey[] = [];
  const seen = new Map<string, number>();

  let nonEmptyCount = 0;

  lines.forEach((rawLine, idx) => {
    const lineNo = idx + 1;
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    nonEmptyCount++;

    // 1. Check for embedded whitespace inside a single line
    if (/\s/.test(trimmed)) {
      const stripped = trimmed.replace(/\s+/g, "");
      const fixes: BsgsFixAction[] = [];
      if (/^(?:0x)?0[23][0-9a-fA-F]{64}$/i.test(stripped)) {
        const clean = stripped.replace(/^0x/i, "").toLowerCase();
        if (tryCompressedPoint(clean).ok) {
          fixes.push({ type: "replace_line", line: lineNo, value: clean, label: `Clean whitespace on line ${lineNo}` });
        }
      }
      diagnostics.push({
        id: `line-${lineNo}-whitespace`,
        code: "whitespace_in_key",
        severity: "error",
        line: lineNo,
        title: `Line ${lineNo}: Whitespace inside public key`,
        summary: `${shortSolver} expects one contiguous 66-character hex public key per line with no spaces or tabs.`,
        explanations: [
          "The pasted key contains spaces, tabs, or multiple keys on the same line.",
          `${shortSolver} reads each key line of the ${inputFileRef} as a single public key token.`,
        ],
        solutions: [
          "Remove spaces inside the hex string, or put each public key on its own separate line.",
        ],
        fixes,
      });
      return;
    }

    // 2. Check for WIF private key first (safety critical)
    if (isWifLike(trimmed)) {
      diagnostics.push({
        id: `line-${lineNo}-wif`,
        code: "wif_private_key",
        severity: "error",
        line: lineNo,
        title: `Line ${lineNo}: This is a WIF private key, not a public key`,
        summary: "Never paste a private key into a public key hunting input or pubkey file.",
        explanations: [
          "The input decoded as a valid Base58Check WIF private key (starts with 5, K, L, 9, or c).",
          `${solverName} searches for a private key from a public key — if you already have the private key, you do not need to hunt for it.`,
        ],
        solutions: [
          "Clear this line immediately and use Verify key in Offline mode if you need to inspect a private key.",
          `Replace this line with a 66-character compressed public key (starts with 02 or 03) or restore the Puzzle #${defaultPuzzleNumber} example.`,
        ],
        fixes: [{ type: "restore_puzzle_key", puzzleNumber: fallbackPuzzle, label: `Use Puzzle #${fallbackPuzzle} public key` }],
      });
      return;
    }

    // 3. Check for Bitcoin / fork address
    if (isBitcoinAddressLike(trimmed)) {
      const matchedAddrPuzzle = puzzleByAddress.get(trimmed);
      const fixes: BsgsFixAction[] = [];
      if (matchedAddrPuzzle?.publicKeyHex) {
        fixes.push({
          type: "replace_line",
          line: lineNo,
          value: matchedAddrPuzzle.publicKeyHex,
          label: `Use Puzzle #${matchedAddrPuzzle.number}'s exposed public key`,
        });
      }
      diagnostics.push({
        id: `line-${lineNo}-addr`,
        code: "bitcoin_address",
        severity: "error",
        line: lineNo,
        title: `Line ${lineNo}: Bitcoin address entered instead of a public key`,
        summary: matchedAddrPuzzle
          ? matchedAddrPuzzle.publicKeyHex
            ? `This is Puzzle #${matchedAddrPuzzle.number}'s Bitcoin address. ${solverName} needs its 66-character exposed compressed public key instead.`
            : `This is Puzzle #${matchedAddrPuzzle.number}'s address, which has no exposed public key on-chain.`
          : `${solverName} requires a 33-byte compressed secp256k1 public key, not a hash-based address.`,
        explanations: [
          "Bitcoin addresses (1…, 3…, bc1q…) contain a one-way HASH160 fingerprint rather than the raw elliptic-curve point.",
          mode === "kangaroo"
            ? "Pollard's Kangaroo performs elliptic-curve point walks and cannot run from an address alone."
            : "Baby-Step Giant-Step (BSGS) performs elliptic-curve point arithmetic and cannot run from an address alone.",
        ],
        solutions: matchedAddrPuzzle?.publicKeyHex
          ? [
              `Use Puzzle #${matchedAddrPuzzle.number}'s exposed compressed public key (${matchedAddrPuzzle.publicKeyHex.slice(0, 14)}…).`,
              "Or switch to KeyHunt -m address mode / cuBitCrack if you intentionally want to scan an address.",
            ]
          : [
              "Paste a 66-character compressed public key (02… or 03…) from a puzzle with an exposed public key (such as #40, #135, #140, #145, #150, #155, #160).",
              `For Hash160-only addresses (like Puzzle #71), use KeyHunt -m address or cuBitCrack instead of ${solverName}.`,
            ],
        fixes,
      });
      return;
    }

    // 4. Check for 0x prefix
    if (/^0x/i.test(trimmed)) {
      const withoutPrefix = trimmed.slice(2);
      const fixes: BsgsFixAction[] = [];
      if (/^0[23][0-9a-fA-F]{64}$/.test(withoutPrefix) && tryCompressedPoint(withoutPrefix).ok) {
        fixes.push({
          type: "replace_line",
          line: lineNo,
          value: withoutPrefix.toLowerCase(),
          label: `Strip 0x prefix on line ${lineNo}`,
        });
      }
      diagnostics.push({
        id: `line-${lineNo}-0x`,
        code: "has_0x_prefix",
        severity: "error",
        line: lineNo,
        title: `Line ${lineNo}: Remove the leading "0x" prefix`,
        summary: `${shortSolver} expects raw hexadecimal public keys without a 0x prefix.`,
        explanations: [
          `Many programming tools and block explorers prepend 0x to hex strings, but ${shortSolver}'s ${inputFileRef} parser rejects the 0x prefix.`,
        ],
        solutions: [
          "Strip the leading 0x so the line begins directly with 02 or 03 and is 66 hex characters long.",
        ],
        fixes,
      });
      return;
    }

    // 5. Non-hex characters
    if (!/^[0-9a-fA-F]+$/.test(trimmed)) {
      diagnostics.push({
        id: `line-${lineNo}-nonhex`,
        code: "non_hex_characters",
        severity: "error",
        line: lineNo,
        title: `Line ${lineNo}: Contains non-hexadecimal characters`,
        summary: "A compressed secp256k1 public key must contain only hexadecimal characters (0–9 and a–f).",
        explanations: [
          "The input includes invalid letters, punctuation, Base58/Bech32 characters, or commentary text.",
        ],
        solutions: [
          "Enter a 66-character hex string starting with 02 or 03 (digits 0–9 and letters a–f only).",
          "Remove any labels, quotes, commas, or comments from the line.",
        ],
        fixes: [],
      });
      return;
    }

    const lower = trimmed.toLowerCase();

    // 6. 40-char HASH160
    if (lower.length === 40) {
      diagnostics.push({
        id: `line-${lineNo}-h160`,
        code: "hash160_input",
        severity: "error",
        line: lineNo,
        title: `Line ${lineNo}: Looks like a 20-byte HASH160 (40 hex characters)`,
        summary: "BSGS cannot search from a HASH160 fingerprint — it requires the 33-byte compressed public key.",
        explanations: [
          "40 hex characters (20 bytes) is the length of RIPEMD160(SHA256(pubkey)), also known as HASH160.",
          "HASH160 is a one-way cryptographic hash and cannot be reversed back into an elliptic-curve point.",
        ],
        solutions: [
          "Use KeyHunt -m rmd160 mode or cuBitCrack for HASH160-only targets.",
          "For BSGS mode, supply the full 66-character compressed public key (02… or 03…).",
        ],
        fixes: [],
      });
      return;
    }

    // 7. 64-char hex (x-only XPOINT or raw 256-bit private key)
    if (lower.length === 64) {
      const evenPt = tryCompressedPoint("02" + lower);
      const oddPt = tryCompressedPoint("03" + lower);
      const fixes: BsgsFixAction[] = [];
      const explanations = [
        "64 hex characters (32 bytes) is either an x-only (BIP-340 / XPOINT) public key missing its 02/03 parity prefix, OR a raw 256-bit private key.",
        "Never paste a private key here — BSGS only takes public keys.",
      ];
      const solutions: string[] = [];
      if (evenPt.ok && oddPt.ok) {
        const evenPuzzle = puzzleByPubkey.get(evenPt.compressed);
        const oddPuzzle = puzzleByPubkey.get(oddPt.compressed);
        if (evenPuzzle) {
          explanations.push(`Prepending 02 matches Puzzle #${evenPuzzle.number}'s exposed compressed public key.`);
        } else if (oddPuzzle) {
          explanations.push(`Prepending 03 matches Puzzle #${oddPuzzle.number}'s exposed compressed public key.`);
        }
        fixes.push(
          { type: "replace_line", line: lineNo, value: evenPt.compressed, label: evenPuzzle ? `Use even Y (02… · Puzzle #${evenPuzzle.number})` : `Use even Y (02…)` },
          { type: "replace_line", line: lineNo, value: oddPt.compressed, label: oddPuzzle ? `Use odd Y (03… · Puzzle #${oddPuzzle.number})` : `Use odd Y (03…)` },
        );
        solutions.push(
          "If this is an x-only XPOINT public key, prepend 02 (even Y) or 03 (odd Y) for BSGS mode, or use KeyHunt -m xpoint mode instead.",
          "If this is a private key, clear it immediately and use Verify key in Offline mode.",
        );
      } else {
        explanations.push("This 32-byte value is not a valid X coordinate on the secp256k1 curve, so it cannot be lifted to a compressed public key.");
        solutions.push("Verify you copied the full 66-character compressed public key starting with 02 or 03.");
      }
      diagnostics.push({
        id: `line-${lineNo}-xonly`,
        code: "xonly_or_private_key",
        severity: "error",
        line: lineNo,
        title: `Line ${lineNo}: 64-character hex (x-only XPOINT or private key)`,
        summary: "KeyHunt BSGS mode needs a 66-character compressed public key with its 02 or 03 parity prefix.",
        explanations,
        solutions,
        fixes,
      });
      return;
    }

    // 8. 130-char uncompressed public key (04 + X + Y)
    if (lower.length === 130 && lower.startsWith("04")) {
      try {
        const P = secp256k1.Point.fromBytes(hexToBytes(lower));
        P.assertValidity();
        const compressed = bytesToHex(P.toBytes(true));
        diagnostics.push({
          id: `line-${lineNo}-uncompressed`,
          code: "uncompressed_pubkey",
          severity: "error",
          line: lineNo,
          title: `Line ${lineNo}: Uncompressed public key (130 hex characters)`,
          summary: "This is a valid secp256k1 point, but KeyHunt BSGS pubkey files should use the 66-character compressed form (02… or 03…).",
          explanations: [
            "Uncompressed keys start with 04 and include both 32-byte X and Y coordinates (65 bytes / 130 hex chars).",
            "Every Bitcoin puzzle exposed public key and standard BSGS input uses the 33-byte compressed form.",
          ],
          solutions: [
            `Compress this point to ${compressed.slice(0, 14)}… (66 hex characters).`,
          ],
          fixes: [{ type: "replace_line", line: lineNo, value: compressed, label: `Compress line ${lineNo} to 02/03…` }],
        });
      } catch {
        diagnostics.push({
          id: `line-${lineNo}-bad-uncompressed`,
          code: "invalid_curve_point",
          severity: "error",
          line: lineNo,
          title: `Line ${lineNo}: Uncompressed key is not a valid secp256k1 point`,
          summary: "The 65-byte coordinates do not satisfy the secp256k1 curve equation y² ≡ x³ + 7 (mod p).",
          explanations: [
            "A character in the X or Y coordinate was mistyped, truncated, or corrupted.",
          ],
          solutions: [
            "Re-copy the public key from its source transaction or puzzle entry and verify all 130 characters (or use the 66-char compressed form).",
          ],
          fixes: [],
        });
      }
      return;
    }

    // 9. Wrong length (anything other than 66 hex chars)
    if (lower.length !== 66) {
      diagnostics.push({
        id: `line-${lineNo}-len`,
        code: "wrong_length",
        severity: "error",
        line: lineNo,
        title: `Line ${lineNo}: Wrong length (${lower.length} hex characters; expected 66)`,
        summary: "A compressed secp256k1 public key must be exactly 66 hexadecimal characters (33 bytes).",
        explanations: [
          lower.length < 66
            ? `The key is missing ${66 - lower.length} hex character(s) — it may have been truncated when copying.`
            : `The key has ${lower.length - 66} extra hex character(s) — extra bytes or two concatenated keys may have been pasted.`,
        ],
        solutions: [
          "Paste a complete 66-character compressed public key starting with 02 or 03.",
          "If pasting multiple keys, place each 66-character key on its own line.",
        ],
        fixes: [],
      });
      return;
    }

    // 10. Invalid prefix byte on 66-char hex
    if (!lower.startsWith("02") && !lower.startsWith("03")) {
      diagnostics.push({
        id: `line-${lineNo}-prefix`,
        code: "invalid_prefix",
        severity: "error",
        line: lineNo,
        title: `Line ${lineNo}: Invalid prefix byte "${lower.slice(0, 2)}" (must be 02 or 03)`,
        summary: "Compressed secp256k1 public keys always begin with 02 (even Y) or 03 (odd Y).",
        explanations: [
          `The first byte is 0x${lower.slice(0, 2)}, which is not a valid compressed SEC1 point prefix.`,
          "A leading character may have been mistyped or a non-public-key 33-byte value was pasted.",
        ],
        solutions: [
          "Verify the key starts with 02 or 03 from the original exposed transaction or puzzle table.",
        ],
        fixes: [],
      });
      return;
    }

    // 11. Mathematical curve check on secp256k1
    const pt = tryCompressedPoint(lower);
    if (!pt.ok) {
      diagnostics.push({
        id: `line-${lineNo}-curve`,
        code: "invalid_curve_point",
        severity: "error",
        line: lineNo,
        title: `Line ${lineNo}: Not a valid point on the secp256k1 curve`,
        summary: "This 66-character hex string does not correspond to any valid secp256k1 public key.",
        explanations: [
          "Either the X coordinate is 0, greater than or equal to the field prime p, or x³ + 7 has no square root modulo p.",
          "Even a single mistyped hex character has roughly a 50% chance of failing the curve check (and a 100% chance of pointing to the wrong key).",
        ],
        solutions: [
          "Re-copy the exact 66-character compressed public key from the source transaction or Puzzles directory.",
          "Double-check for swapped characters (such as 0/O or b/d/8).",
        ],
        fixes: [],
      });
      return;
    }

    // 12. Valid secp256k1 compressed point! Check duplicates & puzzle cross-reference
    const firstSeenLine = seen.get(pt.compressed);
    const matchedPuzzle = puzzleByPubkey.get(pt.compressed) ?? puzzleByAddress.get(pt.addr) ?? null;

    if (firstSeenLine !== undefined) {
      diagnostics.push({
        id: `line-${lineNo}-dup`,
        code: "duplicate_key",
        severity: "warning",
        line: lineNo,
        title: `Line ${lineNo}: Duplicate of line ${firstSeenLine}`,
        summary: "This exact compressed public key already appears earlier in the input.",
        explanations: [
          "Repeating the same public key in the -f file adds redundant checks without increasing search coverage.",
        ],
        solutions: [
          "Remove duplicate lines so each target public key appears only once.",
        ],
        fixes: [{ type: "deduplicate", label: "Remove duplicate keys" }],
      });
    } else {
      seen.set(pt.compressed, lineNo);
    }

    validKeys.push({
      line: lineNo,
      raw: trimmed,
      compressed: pt.compressed,
      xOnly: pt.xOnly,
      hash160: pt.h160,
      derivedAddress: pt.addr,
      matchedPuzzle,
    });
  });

  if (nonEmptyCount === 0) {
    diagnostics.push({
      id: "empty-input",
      code: "empty_input",
      severity: "error",
      line: null,
      title: "No public key entered",
      summary: mode === "kangaroo"
        ? "Enter at least one 66-character compressed secp256k1 public key (02… or 03…) to generate in.txt and the Kangaroo command."
        : "Enter at least one 66-character compressed secp256k1 public key (02… or 03…) to generate the pubkey file and BSGS command.",
      explanations: [
        mode === "kangaroo"
          ? "Kangaroo reads the hex range (lines 1–2) and target public key(s) (line 3+) from in.txt."
          : "KeyHunt BSGS mode reads target public keys from the file passed to -f.",
      ],
      solutions: [
        `Paste a compressed public key (one per line), or restore the Puzzle #${defaultPuzzleNumber} example.`,
      ],
      fixes: [{ type: "restore_puzzle_key", puzzleNumber: fallbackPuzzle, label: `Restore Puzzle #${fallbackPuzzle} example` }],
    });
  }

  // Deduplicated valid keys for file output
  const uniqueMap = new Map<string, BsgsParsedKey>();
  for (const k of validKeys) {
    if (!uniqueMap.has(k.compressed)) uniqueMap.set(k.compressed, k);
  }
  const uniqueKeys = [...uniqueMap.values()];

  // Detected distinct puzzles among valid keys
  const detectedMap = new Map<number, PuzzleInfo>();
  for (const k of uniqueKeys) {
    if (k.matchedPuzzle) detectedMap.set(k.matchedPuzzle.number, k.matchedPuzzle);
  }
  const detectedPuzzles = [...detectedMap.values()].sort((a, b) => a.number - b.number);

  // Puzzle-range cross-checks
  if (!resolvedPuzzle.publicKeyHex) {
    const fixes: BsgsFixAction[] = [];
    if (detectedPuzzles.length === 1 && detectedPuzzles[0]!.publicKeyHex) {
      fixes.push({
        type: "select_puzzle",
        puzzleNumber: detectedPuzzles[0]!.number,
        label: `Switch target range to Puzzle #${detectedPuzzles[0]!.number}`,
      });
    }
    fixes.push({
      type: "select_puzzle",
      puzzleNumber: defaultPuzzleNumber,
      label: `Switch to Puzzle #${defaultPuzzleNumber} (exposed pubkey)`,
    });
    diagnostics.push({
      id: "hash160-only-puzzle",
      code: "hash160_only_puzzle",
      severity: "error",
      line: null,
      title: `Puzzle #${resolvedPuzzle.number} has no exposed public key (Hash160 only)`,
      summary: `Puzzle #${resolvedPuzzle.number} (${resolvedPuzzle.bits}-bit) has never spent on-chain, so its public key is unknown and ${solverName} cannot target it.`,
      explanations: [
        "Only puzzles with an outgoing transaction (such as #135, #140, #145, #150, #155, #160, or solved puzzles) have a known public key.",
        `Searching Puzzle #${resolvedPuzzle.number}'s range with ${solverName} requires a public key whose private scalar actually lies in that bit range.`,
      ],
      solutions: [
        "Select a puzzle with an exposed public key (such as Puzzle #135 or solved test Puzzle #40).",
        `To hunt Hash160-only Puzzle #${resolvedPuzzle.number}, use KeyHunt -m address or cuBitCrack instead.`,
      ],
      fixes,
    });
  }

  if (detectedPuzzles.length > 1) {
    const nums = detectedPuzzles.map((p) => `#${p.number} (${p.bits}-bit)`).join(", ");
    diagnostics.push({
      id: "conflicting-puzzle-ranges",
      code: "conflicting_puzzle_ranges",
      severity: "error",
      line: null,
      title: `Keys belong to conflicting puzzle ranges (${detectedPuzzles.map((p) => "#" + p.number).join(", ")})`,
      summary: `Entered public keys match different creator-defined bit ranges: ${nums}. One ${rangeFlag} cannot cover multiple disjoint puzzle bit ranges efficiently.`,
      explanations: [
        "Each Bitcoin puzzle #n has its private key strictly inside [2^(n-1), 2^n - 1], which is completely disjoint from every other puzzle #m.",
        `Running ${solverName} with one ${rangeFlag} will only search keys inside that single puzzle's bit range — keys from other puzzles cannot be found in it.`,
      ],
      solutions: [
        `Keep only public keys that belong to the same target bit range in a single ${shortSolver} run.`,
        `Run separate ${shortSolver} jobs with each puzzle's own ${rangeFlag}.`,
      ],
      fixes: detectedPuzzles.slice(0, 3).map((p) => ({
        type: "restore_puzzle_key" as const,
        puzzleNumber: p.number,
        label: `Use only Puzzle #${p.number}`,
      })),
    });
  } else if (detectedPuzzles.length === 1 && detectedPuzzles[0]!.number !== resolvedPuzzle.number) {
    const matched = detectedPuzzles[0]!;
    diagnostics.push({
      id: "puzzle-range-mismatch",
      code: "puzzle_pubkey_mismatch",
      severity: "error",
      line: null,
      title: `Public key belongs to Puzzle #${matched.number}, not Puzzle #${resolvedPuzzle.number}`,
      summary: `This public key is Puzzle #${matched.number}'s (${matched.bits}-bit), whose private key lies in ${trimHex(matched.rangeStartHex)}:${trimHex(matched.rangeEndHex)} — outside Puzzle #${resolvedPuzzle.number}'s ${resolvedPuzzle.bits}-bit range.`,
      explanations: [
        `The creator assigned Puzzle #${matched.number} to bit range [2^${matched.bits - 1}, 2^${matched.bits} − 1], which does not overlap Puzzle #${resolvedPuzzle.number}'s range.`,
        `Running ${solverName} with Puzzle #${resolvedPuzzle.number}'s ${rangeFlag} will never find Puzzle #${matched.number}'s private key.`,
      ],
      solutions: [
        `Switch the target puzzle range to Puzzle #${matched.number} so the ${rangeFlag} matches the key's creator-defined keyspace.`,
        resolvedPuzzle.publicKeyHex
          ? `Or replace the key with Puzzle #${resolvedPuzzle.number}'s exposed public key.`
          : `Or choose an exposed-pubkey puzzle.`,
      ],
      fixes: [
        { type: "select_puzzle", puzzleNumber: matched.number, label: `Switch target range to Puzzle #${matched.number}` },
        ...(resolvedPuzzle.publicKeyHex
          ? [{ type: "restore_puzzle_key" as const, puzzleNumber: resolvedPuzzle.number, label: `Use Puzzle #${resolvedPuzzle.number}'s pubkey` }]
          : []),
      ],
    });
  } else if (uniqueKeys.length > 0 && resolvedPuzzle.publicKeyHex) {
    const customKeys = uniqueKeys.filter((k) => !k.matchedPuzzle);
    if (customKeys.length > 0 && detectedPuzzles.length === 0) {
      diagnostics.push({
        id: "custom-key-for-puzzle-range",
        code: "custom_key_for_puzzle_range",
        severity: "warning",
        line: customKeys[0]!.line,
        title: `Custom public key does not match Puzzle #${resolvedPuzzle.number}'s exposed key`,
        summary: `The key is mathematically valid on secp256k1, but it is not Puzzle #${resolvedPuzzle.number}'s creator-assigned public key.`,
        explanations: [
          `Puzzle #${resolvedPuzzle.number}'s exposed public key is ${resolvedPuzzle.publicKeyHex.slice(0, 14)}… (address ${resolvedPuzzle.address}).`,
          `Scanning Puzzle #${resolvedPuzzle.number}'s ${resolvedPuzzle.bits}-bit range will only succeed if your custom key's private scalar actually falls inside [${trimHex(resolvedPuzzle.rangeStartHex)}, ${trimHex(resolvedPuzzle.rangeEndHex)}].`,
        ],
        solutions: [
          `Keep your custom key if you intentionally want to search it inside Puzzle #${resolvedPuzzle.number}'s ${resolvedPuzzle.bits}-bit range.`,
          `Or restore Puzzle #${resolvedPuzzle.number}'s official exposed public key.`,
        ],
        fixes: [
          { type: "restore_puzzle_key", puzzleNumber: resolvedPuzzle.number, label: `Use Puzzle #${resolvedPuzzle.number}'s official pubkey` },
        ],
      });
    }
  }

  const hasErrors = diagnostics.some((d) => d.severity === "error");
  const hasWarnings = diagnostics.some((d) => d.severity === "warning");

  const isExactOfficialPuzzleKey =
    uniqueKeys.length === 1 &&
    resolvedPuzzle.publicKeyHex !== null &&
    uniqueKeys[0]!.compressed === resolvedPuzzle.publicKeyHex.toLowerCase();

  return {
    ok: !hasErrors && uniqueKeys.length > 0,
    hasErrors,
    hasWarnings,
    validKeys,
    uniqueKeys,
    detectedPuzzles,
    resolvedPuzzle,
    diagnostics,
    isExactOfficialPuzzleKey,
    rangeStartHex: trimHex(resolvedPuzzle.rangeStartHex),
    rangeEndHex: trimHex(resolvedPuzzle.rangeEndHex),
  };
}

/**
 * Validate one or more public keys for KeyHunt BSGS mode against secp256k1 math
 * and the 160 Bitcoin puzzles' creator-defined keyspace ranges.
 */
export function validateBsgsPublicKeys(rawInput: string, targetPuzzleNumber: number = DEFAULT_BSGS_PUZZLE_NUMBER): BsgsValidationResult {
  const core = validatePubkeysCore(rawInput, targetPuzzleNumber, "bsgs", DEFAULT_BSGS_PUZZLE_NUMBER);
  const fileName = core.isExactOfficialPuzzleKey
    ? `p${core.resolvedPuzzle.number}_pub.txt`
    : `custom_p${core.resolvedPuzzle.number}_pub.txt`;

  const fileContent = core.uniqueKeys.map((k) => k.compressed).join("\n");
  const subRangeHex = computeSubRangeHex(core.resolvedPuzzle.bits);
  const kFactor = core.resolvedPuzzle.bits <= 45 ? 64 : 512;
  const command = `./keyhunt -m bsgs -f ${fileName} -r ${core.rangeStartHex}:${core.rangeEndHex} -n ${subRangeHex} -k ${kFactor} -t 16 -R -s 10`;

  return {
    ok: core.ok,
    hasErrors: core.hasErrors,
    hasWarnings: core.hasWarnings,
    validKeys: core.validKeys,
    uniqueKeys: core.uniqueKeys,
    detectedPuzzles: core.detectedPuzzles,
    resolvedPuzzle: core.resolvedPuzzle,
    diagnostics: core.diagnostics,
    fileName,
    fileContent,
    rangeStartHex: core.rangeStartHex,
    rangeEndHex: core.rangeEndHex,
    subRangeHex,
    kFactor,
    command,
  };
}

/**
 * Validate one or more public keys for Pollard's Kangaroo against secp256k1 math
 * and the 160 Bitcoin puzzles' creator-defined keyspace ranges, building a 3-line
 * in.txt file (start hex, end hex, pubkey(s)) and CLI command with auto-tuned -d DP bits.
 */
export function validateKangarooPublicKeys(rawInput: string, targetPuzzleNumber: number = DEFAULT_KANGAROO_PUZZLE_NUMBER): KangarooValidationResult {
  const core = validatePubkeysCore(rawInput, targetPuzzleNumber, "kangaroo", DEFAULT_KANGAROO_PUZZLE_NUMBER);
  const prefix = core.isExactOfficialPuzzleKey
    ? `p${core.resolvedPuzzle.number}`
    : `custom_p${core.resolvedPuzzle.number}`;
  const inFileName = `${prefix}_in.txt`;
  const outFileName = `${prefix}_found.txt`;
  const dpBits = suggestedKangarooDpBits(core.resolvedPuzzle.bits);
  const inFileContent = core.uniqueKeys.length > 0
    ? `${core.rangeStartHex}\n${core.rangeEndHex}\n${core.uniqueKeys.map((k) => k.compressed).join("\n")}`
    : "";
  const command = `./kangaroo -t 0 -gpu -d ${dpBits} -o ${outFileName} ${inFileName}`;

  return {
    ok: core.ok,
    hasErrors: core.hasErrors,
    hasWarnings: core.hasWarnings,
    validKeys: core.validKeys,
    uniqueKeys: core.uniqueKeys,
    detectedPuzzles: core.detectedPuzzles,
    resolvedPuzzle: core.resolvedPuzzle,
    diagnostics: core.diagnostics,
    inFileName,
    outFileName,
    inFileContent,
    rangeStartHex: core.rangeStartHex,
    rangeEndHex: core.rangeEndHex,
    dpBits,
    command,
  };
}
