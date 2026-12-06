/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Independent raw-transaction parser that produces a labelled, byte-accurate
 * breakdown of every field. Written separately from the signing library so the
 * signed output is verified by a second implementation.
 */
import type { OutputScriptType, TxBreakdown, TxField, TxFieldCategory, TxGroup } from "./types";
import { classifyScript, scriptToAddress, SCRIPT_TYPE_LABELS } from "./address";
import { formatBtc, formatSats } from "./amount";
import { bytesToHex, concat, hexToBytes, readLE, sha256d } from "./util";

export interface ParsedInput {
  prevTxid: Uint8Array; // internal byte order
  prevVout: number;
  scriptSig: Uint8Array;
  sequence: number;
  witness: Uint8Array[];
}
export interface ParsedOutput {
  value: bigint;
  script: Uint8Array;
}
export interface ParsedTx {
  version: number;
  segwit: boolean;
  inputs: ParsedInput[];
  outputs: ParsedOutput[];
  locktime: number;
  raw: Uint8Array;
  stripped: Uint8Array;
}

class Reader {
  off = 0;
  constructor(public b: Uint8Array) {}
  take(n: number): Uint8Array {
    if (this.off + n > this.b.length) throw new Error(`Unexpected end of data at byte ${this.off} (needed ${n} more bytes)`);
    const s = this.b.slice(this.off, this.off + n);
    this.off += n;
    return s;
  }
  varint(): { value: number; bytes: Uint8Array } {
    const start = this.off;
    const first = this.take(1)[0]!;
    let v: bigint;
    if (first < 0xfd) v = BigInt(first);
    else if (first === 0xfd) {
      v = readLE(this.take(2), 0, 2);
      if (v < 0xfdn) throw new Error(`Non-canonical CompactSize at byte ${start}`);
    } else if (first === 0xfe) {
      v = readLE(this.take(4), 0, 4);
      if (v <= 0xffffn) throw new Error(`Non-canonical CompactSize at byte ${start}`);
    } else {
      v = readLE(this.take(8), 0, 8);
      if (v <= 0xffffffffn) throw new Error(`Non-canonical CompactSize at byte ${start}`);
    }
    if (v > 4_000_000n) throw new Error(`CompactSize value ${v} at byte ${start} is unrealistically large`);
    return { value: Number(v), bytes: this.b.slice(start, this.off) };
  }
}

/** Strict parse of a serialized transaction. Throws on any malformation. */
export function parseTx(raw: Uint8Array): ParsedTx {
  const r = new Reader(raw);
  const version = Number(readLE(r.take(4), 0, 4));
  let segwit = false;
  if (raw[4] === 0x00) {
    if (raw[5] !== 0x01) throw new Error("SegWit marker 0x00 must be followed by flag 0x01");
    segwit = true;
    r.take(2);
  }
  const strippedParts: Uint8Array[] = [raw.slice(0, 4)];
  const ioStart = r.off;
  const nIn = r.varint().value;
  if (nIn === 0) throw new Error("Transaction has zero inputs");
  const inputs: ParsedInput[] = [];
  for (let i = 0; i < nIn; i++) {
    const prevTxid = r.take(32);
    const prevVout = Number(readLE(r.take(4), 0, 4));
    const sl = r.varint().value;
    const scriptSig = r.take(sl);
    const sequence = Number(readLE(r.take(4), 0, 4));
    inputs.push({ prevTxid, prevVout, scriptSig, sequence, witness: [] });
  }
  const nOut = r.varint().value;
  if (nOut === 0) throw new Error("Transaction has zero outputs");
  const outputs: ParsedOutput[] = [];
  for (let i = 0; i < nOut; i++) {
    const value = readLE(r.take(8), 0, 8);
    const sl = r.varint().value;
    const script = r.take(sl);
    outputs.push({ value, script });
  }
  strippedParts.push(raw.slice(ioStart, r.off));
  if (segwit) {
    let anyWitness = false;
    for (const inp of inputs) {
      const n = r.varint().value;
      for (let j = 0; j < n; j++) {
        const l = r.varint().value;
        inp.witness.push(r.take(l));
      }
      if (n > 0) anyWitness = true;
    }
    if (!anyWitness) throw new Error("SegWit flag set but every witness is empty (invalid serialization)");
  }
  const lockBytes = r.take(4);
  const locktime = Number(readLE(lockBytes, 0, 4));
  strippedParts.push(lockBytes);
  if (r.off !== raw.length) throw new Error(`${raw.length - r.off} unexpected trailing bytes after locktime`);
  return { version, segwit, inputs, outputs, locktime, raw, stripped: concat(...strippedParts) };
}

export function txidOf(p: ParsedTx): string {
  return bytesToHex(sha256d(p.stripped).reverse());
}

/* ---------------- Script helpers ---------------- */

interface Push {
  opcode: number;
  data: Uint8Array | null;
  raw: Uint8Array;
  offset: number;
}

export function parsePushes(script: Uint8Array): Push[] | null {
  const out: Push[] = [];
  let i = 0;
  while (i < script.length) {
    const start = i;
    const op = script[i++]!;
    let len = -1;
    if (op >= 0x01 && op <= 0x4b) len = op;
    else if (op === 0x4c) len = script[i++] ?? -1;
    else if (op === 0x4d) {
      len = Number(readLE(script, i, 2));
      i += 2;
    } else if (op === 0x4e) {
      len = Number(readLE(script, i, 4));
      i += 4;
    }
    if (len >= 0) {
      if (i + len > script.length) return null;
      out.push({ opcode: op, data: script.slice(i, i + len), raw: script.slice(start, i + len), offset: start });
      i += len;
    } else out.push({ opcode: op, data: null, raw: script.slice(start, i), offset: start });
  }
  return out;
}

export const SIGHASH_NAMES: Record<number, string> = {
  0x00: "SIGHASH_DEFAULT (Taproot, equivalent to ALL)",
  0x01: "SIGHASH_ALL",
  0x02: "SIGHASH_NONE",
  0x03: "SIGHASH_SINGLE",
  0x81: "SIGHASH_ALL|ANYONECANPAY",
  0x82: "SIGHASH_NONE|ANYONECANPAY",
  0x83: "SIGHASH_SINGLE|ANYONECANPAY",
};

export function isDerSig(b: Uint8Array): boolean {
  // DER sig + 1 sighash byte, strict BIP66 shape check
  if (b.length < 9 || b.length > 73) return false;
  if (b[0] !== 0x30 || b[1] !== b.length - 3) return false;
  const lenR = b[3]!;
  if (b[2] !== 0x02 || 5 + lenR >= b.length) return false;
  const lenS = b[5 + lenR]!;
  if (b[4 + lenR] !== 0x02 || lenR + lenS + 7 !== b.length) return false;
  return true;
}

const OPCODE_NAMES: Record<number, string> = {
  0x00: "OP_0",
  0x51: "OP_1",
  0x76: "OP_DUP",
  0xa9: "OP_HASH160",
  0x87: "OP_EQUAL",
  0x88: "OP_EQUALVERIFY",
  0xac: "OP_CHECKSIG",
  0x6a: "OP_RETURN",
};

export function scriptAsm(script: Uint8Array): string {
  const pushes = parsePushes(script);
  if (!pushes) return "(unparseable script)";
  return pushes
    .map((p) => (p.data ? (p.data.length ? bytesToHex(p.data) : "OP_0") : OPCODE_NAMES[p.opcode] ?? `OP_${p.opcode.toString(16)}`))
    .join(" ");
}

/* ---------------- Breakdown builder ---------------- */

function sequenceMeaning(seq: number, version: number): string {
  const parts: string[] = [`0x${seq.toString(16).padStart(8, "0")}`];
  if (seq === 0xffffffff) parts.push("final — no RBF, nLockTime disabled for this input");
  else if (seq === 0xfffffffe) parts.push("no RBF, nLockTime enabled");
  else parts.push("signals BIP125 Replace-By-Fee (RBF)");
  if (version >= 2 && (seq & 0x80000000) === 0) {
    const v = seq & 0xffff;
    parts.push(seq & 0x00400000 ? `BIP68 relative timelock: ${v * 512} seconds` : v ? `BIP68 relative timelock: ${v} blocks` : "BIP68 relative timelock: 0 (none)");
  }
  return parts.join(" · ");
}

export function locktimeMeaning(lt: number): string {
  if (lt === 0) return "No lock time — valid immediately";
  if (lt < 500_000_000) return `Not valid before block height ${lt.toLocaleString("en-US")}`;
  return `Not valid before ${new Date(lt * 1000).toISOString().replace(".000Z", "Z")}`;
}

function vstr(b: Uint8Array): string {
  return bytesToHex(b);
}

export function decodeTransaction(hex: string): TxBreakdown {
  const empty: TxBreakdown = { ok: false, error: null, groups: [], fields: [], summary: null, inputs: [], outputs: [] };
  const clean = hex.trim().replace(/\s+/g, "").toLowerCase();
  if (clean === "") return { ...empty, error: "Paste a raw transaction in hexadecimal" };
  let raw: Uint8Array;
  try {
    raw = hexToBytes(clean);
  } catch (e) {
    return { ...empty, error: e instanceof Error ? e.message : String(e) };
  }
  let p: ParsedTx;
  try {
    p = parseTx(raw);
  } catch (e) {
    return { ...empty, error: e instanceof Error ? e.message : String(e) };
  }

  const fields: TxField[] = [];
  const groups: TxGroup[] = [{ id: "header", label: "Header", kind: "header" }];
  let off = 0;
  const add = (
    groupId: string,
    category: TxFieldCategory,
    label: string,
    description: string,
    bytes: Uint8Array,
    decoded: string,
    id: string,
    children?: TxField[],
  ): TxField => {
    const f: TxField = { id, groupId, category, label, description, hex: vstr(bytes), offset: off, length: bytes.length, decoded };
    if (children && children.length) f.children = children;
    fields.push(f);
    off += bytes.length;
    return f;
  };
  const r = new Reader(raw);

  add("header", "version", "Version", "Transaction format version. Version 2 enables BIP68 relative timelocks.", r.take(4), String(p.version), "version");
  if (p.segwit) {
    add("header", "segwit-flag", "SegWit marker", "Always 0x00. Tells parsers that witness data follows (BIP144).", r.take(1), "0x00", "marker");
    add("header", "segwit-flag", "SegWit flag", "Always 0x01. Together with the marker, signals a SegWit-serialized transaction.", r.take(1), "0x01", "flag");
  }
  add("header", "count", "Input count", "CompactSize integer: number of inputs (coins being spent).", r.varint().bytes, String(p.inputs.length), "vin-count");

  const inputsOut: TxBreakdown["inputs"] = [];
  p.inputs.forEach((inp, i) => {
    const g = `input-${i}`;
    groups.push({ id: g, label: `Input #${i}`, kind: "input" });
    const txidDisplay = bytesToHex(inp.prevTxid.slice().reverse());
    add(g, "outpoint", "Previous TXID", "ID of the transaction that created the coin being spent. Stored in reverse (little-endian) byte order.", r.take(32), txidDisplay, `in${i}-txid`);
    add(g, "outpoint", "Previous output index (vout)", "Which output of that previous transaction is being spent (4 bytes, little-endian).", r.take(4), String(inp.prevVout), `in${i}-vout`);
    add(g, "count", "scriptSig length", "CompactSize: byte length of the unlocking script that follows.", r.varint().bytes, `${inp.scriptSig.length} bytes`, `in${i}-sslen`);
    const ssStart = off;
    const children: TxField[] = [];
    let pubkey: string | null = null;
    let sighash: string | null = null;
    const pushes = parsePushes(inp.scriptSig);
    if (pushes) {
      pushes.forEach((ps, j) => {
        const d = ps.data;
        let label = `Push #${j}`;
        let desc = "Data pushed onto the script stack.";
        let decoded = d ? `${d.length} bytes` : OPCODE_NAMES[ps.opcode] ?? `opcode 0x${ps.opcode.toString(16)}`;
        if (d && isDerSig(d)) {
          label = "Signature (DER) + sighash type";
          desc = "ECDSA signature proving ownership of the private key, followed by 1 sighash-type byte.";
          sighash = SIGHASH_NAMES[d[d.length - 1]!] ?? `0x${d[d.length - 1]!.toString(16)}`;
          decoded = `${d.length - 1}-byte DER signature · ${sighash}`;
        } else if (d && (d.length === 33 && (d[0] === 2 || d[0] === 3))) {
          label = "Public key (compressed)";
          desc = "The 33-byte public key. Its HASH160 must equal the hash in the coin's locking script. Broadcasting this reveals the public key.";
          pubkey = bytesToHex(d);
          decoded = pubkey;
        } else if (d && d.length === 65 && d[0] === 4) {
          label = "Public key (uncompressed)";
          desc = "The 65-byte uncompressed public key. Broadcasting this reveals the public key.";
          pubkey = bytesToHex(d);
          decoded = pubkey;
        } else if (d && d.length === 22 && d[0] === 0x00 && d[1] === 0x14) {
          label = "Redeem script (P2WPKH)";
          desc = "Nested SegWit: the redeem script OP_0 <20-byte key hash> whose hash matches the P2SH address.";
          decoded = scriptAsm(d);
        }
        children.push({
          id: `in${i}-ss-${j}`,
          groupId: g,
          category: "script",
          label,
          description: desc,
          hex: bytesToHex(ps.raw),
          offset: ssStart + ps.offset,
          length: ps.raw.length,
          decoded,
        });
      });
    }
    add(
      g,
      "script",
      "scriptSig (unlocking script)",
      inp.scriptSig.length ? "Unlocking script: provides the signature and public key for legacy inputs." : "Empty — this input is unlocked by its witness data instead (SegWit).",
      r.take(inp.scriptSig.length),
      inp.scriptSig.length ? scriptAsm(inp.scriptSig) : "(empty)",
      `in${i}-ss`,
      children,
    );
    add(g, "sequence", "Sequence (nSequence)", "Controls Replace-By-Fee signalling, lock-time enforcement and relative timelocks.", r.take(4), sequenceMeaning(inp.sequence, p.version), `in${i}-seq`);
    inputsOut.push({ index: i, prevTxid: txidDisplay, prevVout: inp.prevVout, sequence: inp.sequence, publicKeyHex: pubkey, sighashType: sighash });
  });

  add("header", "count", "Output count", "CompactSize integer: number of outputs (new coins being created).", r.varint().bytes, String(p.outputs.length), "vout-count");
  // move the output-count field into its own logical position (it belongs between inputs and outputs)
  fields[fields.length - 1]!.groupId = "outputs-header";
  groups.push({ id: "outputs-header", label: "Outputs", kind: "header" });

  const outputsOut: TxBreakdown["outputs"] = [];
  let totalOut = 0n;
  p.outputs.forEach((o, i) => {
    const g = `output-${i}`;
    groups.push({ id: g, label: `Output #${i}`, kind: "output" });
    totalOut += o.value;
    const type: OutputScriptType = classifyScript(o.script);
    const address = scriptToAddress(o.script);
    add(g, "value", "Amount", "Value of this output in satoshis (8 bytes, little-endian). 1 BTC = 100,000,000 sats.", r.take(8), `${formatBtc(o.value)} BTC (${formatSats(o.value)} sats)`, `out${i}-value`);
    add(g, "count", "scriptPubKey length", "CompactSize: byte length of the locking script that follows.", r.varint().bytes, `${o.script.length} bytes`, `out${i}-splen`);
    add(
      g,
      "script",
      "scriptPubKey (locking script)",
      `Locking script: defines who can spend this output. ${SCRIPT_TYPE_LABELS[type]}.`,
      r.take(o.script.length),
      `${address ?? "(no address)"} · ${scriptAsm(o.script)}`,
      `out${i}-spk`,
    );
    outputsOut.push({ index: i, valueSats: o.value.toString(), address, scriptType: type, scriptPubKeyHex: bytesToHex(o.script) });
  });

  if (p.segwit) {
    p.inputs.forEach((inp, i) => {
      const g = `witness-${i}`;
      groups.push({ id: g, label: `Witness for input #${i}`, kind: "witness" });
      add(g, "witness", "Witness item count", "CompactSize: number of stack items in this input's witness.", r.varint().bytes, String(inp.witness.length), `wit${i}-count`);
      inp.witness.forEach((w, j) => {
        const lenBytes = r.varint().bytes;
        const body = r.take(w.length);
        let label = `Witness item #${j}`;
        let desc = "Witness stack element.";
        let decoded = w.length ? `${w.length} bytes` : "(empty)";
        if (isDerSig(w)) {
          label = "Signature (DER) + sighash type";
          desc = "ECDSA signature for this SegWit v0 input, followed by 1 sighash-type byte.";
          const sh = SIGHASH_NAMES[w[w.length - 1]!] ?? `0x${w[w.length - 1]!.toString(16)}`;
          decoded = `${w.length - 1}-byte DER signature · ${sh}`;
          inputsOut[i]!.sighashType = sh;
        } else if (w.length === 33 && (w[0] === 2 || w[0] === 3)) {
          label = "Public key (compressed)";
          desc = "33-byte public key. Revealed publicly when this transaction is broadcast.";
          decoded = bytesToHex(w);
          inputsOut[i]!.publicKeyHex = decoded;
        } else if (w.length === 64 || w.length === 65) {
          label = "Schnorr signature (BIP340)";
          desc = "Taproot key-path signature. 64 bytes = SIGHASH_DEFAULT; 65 bytes = explicit sighash byte appended.";
          const sh = w.length === 64 ? SIGHASH_NAMES[0]! : SIGHASH_NAMES[w[64]!] ?? `0x${w[64]!.toString(16)}`;
          decoded = `Schnorr signature · ${sh}`;
          inputsOut[i]!.sighashType = sh;
        }
        const f = add(g, "witness", label, desc, concat(lenBytes, body), decoded, `wit${i}-${j}`);
        f.children = [
          { id: `wit${i}-${j}-len`, groupId: g, category: "count", label: "Item length", description: "CompactSize byte length of this witness item.", hex: bytesToHex(lenBytes), offset: f.offset, length: lenBytes.length, decoded: `${w.length} bytes` },
          { id: `wit${i}-${j}-data`, groupId: g, category: "witness", label: "Item data", description: desc, hex: bytesToHex(body), offset: f.offset + lenBytes.length, length: body.length, decoded },
        ];
      });
    });
  }

  groups.push({ id: "footer", label: "Footer", kind: "footer" });
  add("footer", "locktime", "Lock time (nLockTime)", "Earliest block height (< 500,000,000) or Unix time at which the transaction may be mined.", r.take(4), locktimeMeaning(p.locktime), "locktime");

  const weight = p.stripped.length * 3 + raw.length;
  const rbf = p.inputs.some((i) => i.sequence < 0xfffffffe);
  return {
    ok: true,
    error: null,
    groups,
    fields,
    summary: {
      txid: txidOf(p),
      wtxid: bytesToHex(sha256d(raw).reverse()),
      segwit: p.segwit,
      sizeBytes: raw.length,
      vsize: Math.ceil(weight / 4),
      weight,
      version: p.version,
      locktime: p.locktime,
      locktimeMeaning: locktimeMeaning(p.locktime),
      inputCount: p.inputs.length,
      outputCount: p.outputs.length,
      rbfSignaled: rbf,
      totalOutSats: totalOut.toString(),
    },
    inputs: inputsOut,
    outputs: outputsOut,
  };
}
