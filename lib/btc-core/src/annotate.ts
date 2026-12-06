/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Byte-exact annotation of a raw transaction, down to the smallest parts:
 * every push opcode, every DER tag and length, the signature's r and s values,
 * the sighash byte, the public key prefix and X/Y coordinates. Each segment is
 * a leaf, so concatenating the segments in order must give back the exact raw hex.
 * annotateRawTx re-checks that and reports any gap, overlap or mismatch.
 */
import { formatBtc, formatSats } from "./amount";
import { classifyScript, scriptToAddress, SCRIPT_TYPE_LABELS } from "./address";
import { isDerSig, parsePushes, parseTx, SIGHASH_NAMES, locktimeMeaning, type ParsedTx } from "./decode";
import type { CheckResult } from "./types";
import { bytesToHex, hexToBytes, readLE } from "./util";

export type AnnotCategory =
  | "version" | "segwit-flag" | "count" | "outpoint" | "sequence" | "value" | "locktime"
  | "opcode" | "push" | "der" | "sig-r" | "sig-s" | "sighash" | "pubkey" | "hash" | "data";

export interface AnnotSegment {
  /** Byte offset in the raw transaction */
  offset: number;
  length: number;
  hex: string;
  /** Short tag printed above the bytes, e.g. "r", "s", "len", "OP_DUP" */
  tag: string;
  /** Full label, e.g. "Signature r value" */
  label: string;
  /** Human-readable value */
  decoded: string;
  /** What this part is for and what to check */
  note: string;
  category: AnnotCategory;
  /** Section path, e.g. "Input #0 › scriptSig › Signature" */
  section: string;
}

export interface RawAnnotation {
  ok: boolean;
  error: string | null;
  totalBytes: number;
  segments: AnnotSegment[];
  sections: string[];
  checks: CheckResult[];
}

const SECP_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const OPS: Record<number, string> = {
  0x00: "OP_0", 0x51: "OP_1", 0x76: "OP_DUP", 0xa9: "OP_HASH160", 0x87: "OP_EQUAL",
  0x88: "OP_EQUALVERIFY", 0xac: "OP_CHECKSIG", 0x6a: "OP_RETURN",
};
const OP_NOTES: Record<number, string> = {
  0x00: "Pushes an empty value. In a locking script it is the SegWit version 0 marker.",
  0x51: "Pushes the number 1. In a locking script it is the SegWit version 1 (Taproot) marker.",
  0x76: "Duplicates the public key on the stack so it can be hashed and still used for the signature check.",
  0xa9: "Hashes the top stack item with SHA-256 then RIPEMD-160.",
  0x87: "Checks the two top stack items are equal.",
  0x88: "Checks the computed hash equals the expected hash; fails the script if not.",
  0xac: "Checks the signature against the public key and this transaction.",
  0x6a: "Marks the output as unspendable data.",
};
const toBig = (b: Uint8Array) => (b.length ? BigInt("0x" + bytesToHex(b)) : 0n);

export function annotateRawTx(hex: string): RawAnnotation {
  const empty: RawAnnotation = { ok: false, error: null, totalBytes: 0, segments: [], sections: [], checks: [] };
  const clean = hex.trim().replace(/\s+/g, "").toLowerCase();
  let raw: Uint8Array;
  let p: ParsedTx;
  try {
    raw = hexToBytes(clean);
    p = parseTx(raw);
  } catch (e) {
    return { ...empty, error: e instanceof Error ? e.message : String(e) };
  }

  const segs: AnnotSegment[] = [];
  const checks: CheckResult[] = [];
  const sections: string[] = [];
  let off = 0;
  let section = "";
  const sec = (s: string) => { section = s; if (!sections.includes(s)) sections.push(s); };
  const put = (length: number, category: AnnotCategory, tag: string, label: string, decoded: string, note: string) => {
    const b = raw.slice(off, off + length);
    if (b.length !== length) throw new Error(`Ran out of bytes at offset ${off} while reading ${label}`);
    segs.push({ offset: off, length, hex: bytesToHex(b), tag, label, decoded, note, category, section });
    off += length;
    return b;
  };
  const varint = (tag: string, label: string, note: string, unit = "") => {
    const first = raw[off]!;
    const n = first < 0xfd ? 1 : first === 0xfd ? 3 : first === 0xfe ? 5 : 9;
    const v = n === 1 ? BigInt(first) : readLE(raw.slice(off + 1, off + n), 0, n - 1);
    put(n, "count", tag, label, `${v}${unit}`, note + (n > 1 ? ` (0x${first.toString(16)} prefix + ${n - 1}-byte little-endian number)` : ""));
    return Number(v);
  };

  /** Splits "DER signature + sighash byte" into tag/length/r/s/sighash parts. */
  const signature = (where: string) => {
    const start = off;
    const total = raw[off + 1]!;
    put(1, "der", "30", "DER sequence tag", "0x30", "Marks the start of a DER-encoded signature (a sequence of two integers r and s).");
    put(1, "der", "len", "DER sequence length", `${total} bytes`, "Number of bytes for r and s together, including their tags and lengths. Must equal the bytes that follow, minus the sighash byte.");
    put(1, "der", "02", "Integer tag (r)", "0x02", "Marks the next value as a DER integer: the r value.");
    const rl = raw[off]!;
    put(1, "der", "r len", "Length of r", `${rl} bytes`, rl === 33 ? "33 bytes: r starts with a 0x00 padding byte because its top bit is set. This is normal." : "Length of the r value in bytes (normally 32, or 33 with a 0x00 padding byte).");
    const r = put(rl, "sig-r", "r", "Signature r value", "0x" + bytesToHex(r_strip(raw.slice(off, off + rl))), "The x-coordinate of the random point used for this signature. Must be between 1 and n-1 of secp256k1.");
    put(1, "der", "02", "Integer tag (s)", "0x02", "Marks the next value as a DER integer: the s value.");
    const sl = raw[off]!;
    put(1, "der", "s len", "Length of s", `${sl} bytes`, "Length of the s value in bytes (normally 32, sometimes fewer).");
    const s = put(sl, "sig-s", "s", "Signature s value", "0x" + bytesToHex(r_strip(raw.slice(off, off + sl))), "The proof part of the signature. Must be in the lower half of the curve order (low-S) or nodes will reject the transaction.");
    const shb = raw[off]!;
    put(1, "sighash", "sighash", "Sighash type", SIGHASH_NAMES[shb] ?? `0x${shb.toString(16)}`, "Says which parts of the transaction the signature covers. SIGHASH_ALL (0x01) covers every input and output, so nothing can be changed after signing.");
    const rv = toBig(r), sv = toBig(s);
    checks.push({ id: `sig-range-${start}`, label: `${where}: r and s are valid numbers`, status: rv > 0n && rv < SECP_N && sv > 0n && sv < SECP_N ? "pass" : "fail", detail: "Both must be between 1 and n-1 of the secp256k1 curve." });
    checks.push({ id: `sig-lows-${start}`, label: `${where}: s is low (BIP62)`, status: sv <= SECP_N / 2n ? "pass" : "fail", detail: sv <= SECP_N / 2n ? "Standard nodes will relay it." : "High-S signatures are non-standard and will be rejected." });
    checks.push({ id: `sig-hash-${start}`, label: `${where}: sighash type`, status: shb === 0x01 ? "pass" : "warn", detail: shb === 0x01 ? "SIGHASH_ALL: every input and output is locked by the signature." : `${SIGHASH_NAMES[shb] ?? "unknown"}: parts of the transaction could be changed by someone else.` });
  };
  const schnorr = (len: number, where: string) => {
    put(32, "sig-r", "R.x", "Schnorr nonce point R (x-coordinate)", "", "First half of a BIP340 Schnorr signature.");
    segs[segs.length - 1]!.decoded = "0x" + segs[segs.length - 1]!.hex;
    put(32, "sig-s", "s", "Schnorr s value", "", "Second half of a BIP340 Schnorr signature. Must be below the curve order n.");
    segs[segs.length - 1]!.decoded = "0x" + segs[segs.length - 1]!.hex;
    if (len === 65) { const b = raw[off]!; put(1, "sighash", "sighash", "Sighash type", SIGHASH_NAMES[b] ?? `0x${b.toString(16)}`, "Explicit sighash byte."); }
    checks.push({ id: `schnorr-${off}`, label: `${where}: Taproot signature`, status: "info", detail: len === 64 ? "64 bytes, SIGHASH_DEFAULT (covers everything)." : "65 bytes, explicit sighash byte." });
  };
  const pubkey = (len: number) => {
    const prefix = raw[off]!;
    put(1, "pubkey", "prefix", "Public key prefix", `0x${prefix.toString(16).padStart(2, "0")}`, prefix === 4 ? "0x04 = uncompressed key; full X and Y coordinates follow." : `0x0${prefix} = compressed key; Y coordinate is ${prefix === 2 ? "even" : "odd"}.`);
    put(32, "pubkey", "X", "Public key X coordinate", "", "X coordinate of the public key. Its HASH160 must match the coin's address.");
    segs[segs.length - 1]!.decoded = "0x" + segs[segs.length - 1]!.hex;
    if (len === 65) { put(32, "pubkey", "Y", "Public key Y coordinate", "", "Y coordinate (uncompressed keys only)."); segs[segs.length - 1]!.decoded = "0x" + segs[segs.length - 1]!.hex; }
  };
  const pushLen = (dataLen: number, what: string) => {
    const op = raw[off]!;
    const n = op === 0x4c ? 2 : op === 0x4d ? 3 : op === 0x4e ? 5 : 1;
    put(n, "push", "push", `Push length (${what})`, `${dataLen} bytes`, n === 1 ? `Opcode 0x${op.toString(16).padStart(2, "0")}: push the next ${dataLen} bytes onto the stack.` : `OP_PUSHDATA: push the next ${dataLen} bytes.`);
  };
  /** Walks a script byte by byte. ctx is "scriptSig" or "scriptPubKey". */
  const script = (bytes: Uint8Array, base: string, where: string) => {
    const pushes = parsePushes(bytes);
    if (!pushes) { sec(base); put(bytes.length, "data", "script", "Unparseable script", `${bytes.length} bytes`, "These bytes do not form valid script pushes."); return; }
    pushes.forEach((ps) => {
      const d = ps.data;
      if (!d || (d.length === 0 && ps.opcode === 0)) {
        sec(base);
        put(1, "opcode", OPS[ps.opcode] ?? `0x${ps.opcode.toString(16)}`, OPS[ps.opcode] ?? "Opcode", OPS[ps.opcode] ?? `0x${ps.opcode.toString(16)}`, OP_NOTES[ps.opcode] ?? "Script instruction.");
        return;
      }
      if (isDerSig(d)) { sec(base + " › Signature"); pushLen(d.length, "signature"); signature(where); return; }
      if ((d.length === 33 && (d[0] === 2 || d[0] === 3)) || (d.length === 65 && d[0] === 4)) { sec(base + " › Public key"); pushLen(d.length, "public key"); pubkey(d.length); return; }
      if (d.length === 22 && d[0] === 0 && d[1] === 0x14) {
        sec(base + " › Redeem script");
        pushLen(22, "redeem script");
        put(1, "opcode", "OP_0", "OP_0 (witness v0)", "OP_0", "SegWit version 0.");
        put(1, "push", "push", "Push length (key hash)", "20 bytes", "Push the next 20 bytes.");
        put(20, "hash", "hash160", "Public key hash", "0x" + bytesToHex(d.slice(2)), "HASH160 of the public key in the witness.");
        return;
      }
      sec(base);
      pushLen(d.length, d.length === 20 ? "hash" : d.length === 32 ? "32-byte program" : "data");
      put(d.length, d.length === 20 || d.length === 32 ? "hash" : "data", d.length === 20 ? "hash160" : d.length === 32 ? "program" : "data",
        d.length === 20 ? "20-byte hash" : d.length === 32 ? "32-byte witness program" : "Data", "0x" + bytesToHex(d),
        d.length === 20 ? "Hash of the public key (or script) that can spend this output. It must match the address you entered." : d.length === 32 ? "SegWit v1 Taproot output key, or v0 script hash." : "Pushed data.");
    });
  };

  try {
    sec("Header");
    put(4, "version", "version", "Version", String(p.version), "Transaction format version (4 bytes, little-endian). Version 2 enables relative timelocks.");
    if (p.segwit) {
      put(1, "segwit-flag", "marker", "SegWit marker", "0x00", "Always 0x00. Says this transaction includes witness data.");
      put(1, "segwit-flag", "flag", "SegWit flag", "0x01", "Always 0x01.");
    }
    varint("vin", "Input count", "Number of coins being spent.");
    p.inputs.forEach((inp, i) => {
      sec(`Input #${i}`);
      put(32, "outpoint", "prev txid", "Previous TXID (byte-reversed)", bytesToHex(inp.prevTxid.slice().reverse()), "The transaction that created the coin. Stored reversed; the decoded value is how explorers show it. Check it matches your coin.");
      put(4, "outpoint", "vout", "Previous output index", String(inp.prevVout), "Which output of that transaction is spent (4 bytes, little-endian).");
      varint("ss len", "scriptSig length", "Byte length of the unlocking script.", " bytes");
      if (inp.scriptSig.length) script(inp.scriptSig, `Input #${i} › scriptSig`, `Input #${i}`);
      sec(`Input #${i} › Sequence`);
      put(4, "sequence", "sequence", "Sequence", `0x${inp.sequence.toString(16).padStart(8, "0")}${inp.sequence < 0xfffffffe ? " (RBF on)" : ""}`, "Controls Replace-By-Fee and timelocks for this input.");
    });
    sec("Outputs");
    varint("vout", "Output count", "Number of new coins being created.");
    p.outputs.forEach((o, i) => {
      sec(`Output #${i}`);
      put(8, "value", "amount", "Amount (sats, little-endian)", `${formatBtc(o.value)} BTC = ${formatSats(o.value)} sats`, "Value of this output. Check it is the amount you expect.");
      varint("spk len", "scriptPubKey length", "Byte length of the locking script.", " bytes");
      const type = classifyScript(o.script);
      script(o.script, `Output #${i} › scriptPubKey (${scriptToAddress(o.script) ?? SCRIPT_TYPE_LABELS[type]})`, `Output #${i}`);
    });
    if (p.segwit) {
      p.inputs.forEach((inp, i) => {
        sec(`Witness #${i}`);
        varint("items", "Witness item count", "Number of items in this input's witness.");
        inp.witness.forEach((w) => {
          const kind = isDerSig(w) ? "Signature" : (w.length === 33 && (w[0] === 2 || w[0] === 3)) ? "Public key" : (w.length === 64 || w.length === 65) ? "Schnorr signature" : "Item";
          sec(`Witness #${i} › ${kind}`);
          varint("len", `Item length (${kind.toLowerCase()})`, "Byte length of this witness item.", " bytes");
          if (kind === "Signature") signature(`Witness #${i}`);
          else if (kind === "Public key") pubkey(33);
          else if (kind === "Schnorr signature") schnorr(w.length, `Witness #${i}`);
          else if (w.length) put(w.length, "data", "data", "Witness data", `${w.length} bytes`, "Witness stack item.");
        });
      });
    }
    sec("Footer");
    put(4, "locktime", "locktime", "Lock time", locktimeMeaning(p.locktime), "Earliest block or time this transaction may be mined (4 bytes, little-endian).");
  } catch (e) {
    return { ...empty, error: e instanceof Error ? e.message : String(e) };
  }

  // ---- completeness: the segments must tile the raw bytes exactly
  let cursor = 0, gaps = 0;
  for (const s of segs) { if (s.offset !== cursor) gaps++; cursor = s.offset + s.length; }
  const rebuilt = segs.map((s) => s.hex).join("");
  checks.unshift(
    { id: "tile", label: "Every byte is labelled", status: gaps === 0 && cursor === raw.length ? "pass" : "fail", detail: `${cursor} of ${raw.length} bytes covered by ${segs.length} labelled parts${gaps ? `, ${gaps} gap(s)` : ", no gaps or overlaps"}.` },
    { id: "rebuild", label: "Labelled parts rebuild the exact transaction", status: rebuilt === clean ? "pass" : "fail", detail: rebuilt === clean ? "Joining all parts in order gives back the signed hex, character for character." : "Joining the parts does NOT give the signed hex. Do not broadcast." },
  );
  return { ok: !checks.some((c) => c.status === "fail"), error: null, totalBytes: raw.length, segments: segs, sections, checks };
}

/** Removes a leading 0x00 DER padding byte for display. */
function r_strip(b: Uint8Array): Uint8Array {
  return b.length > 1 && b[0] === 0 ? b.slice(1) : b;
}
