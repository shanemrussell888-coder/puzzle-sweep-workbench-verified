/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Independent signature-hash computation (legacy, BIP143, BIP341) used to verify
 * every signature produced by the signing library before the user ever sees
 * "ready to broadcast".
 */
import { secp256k1, schnorr } from "@noble/curves/secp256k1.js";
import type { ParsedTx } from "./decode";
import { concat, encodeVarInt, le, sha256, sha256d, utf8 } from "./util";

function serOutputs(tx: ParsedTx): Uint8Array {
  return concat(...tx.outputs.map((o) => concat(le(o.value, 8), encodeVarInt(o.script.length), o.script)));
}

export function sighashLegacy(tx: ParsedTx, idx: number, scriptCode: Uint8Array, hashType: number): Uint8Array {
  if (hashType !== 0x01) throw new Error("Only SIGHASH_ALL is used by this tool");
  const parts: Uint8Array[] = [le(tx.version, 4), encodeVarInt(tx.inputs.length)];
  tx.inputs.forEach((inp, i) => {
    const s = i === idx ? scriptCode : new Uint8Array();
    parts.push(inp.prevTxid, le(inp.prevVout, 4), encodeVarInt(s.length), s, le(inp.sequence, 4));
  });
  parts.push(encodeVarInt(tx.outputs.length), serOutputs(tx), le(tx.locktime, 4), le(hashType, 4));
  return sha256d(concat(...parts));
}

export function sighashBip143(tx: ParsedTx, idx: number, scriptCode: Uint8Array, amount: bigint, hashType: number): Uint8Array {
  if (hashType !== 0x01) throw new Error("Only SIGHASH_ALL is used by this tool");
  const hashPrevouts = sha256d(concat(...tx.inputs.map((i) => concat(i.prevTxid, le(i.prevVout, 4)))));
  const hashSequence = sha256d(concat(...tx.inputs.map((i) => le(i.sequence, 4))));
  const hashOutputs = sha256d(serOutputs(tx));
  const inp = tx.inputs[idx]!;
  return sha256d(
    concat(
      le(tx.version, 4),
      hashPrevouts,
      hashSequence,
      inp.prevTxid,
      le(inp.prevVout, 4),
      encodeVarInt(scriptCode.length),
      scriptCode,
      le(amount, 8),
      le(inp.sequence, 4),
      hashOutputs,
      le(tx.locktime, 4),
      le(hashType, 4),
    ),
  );
}

function taggedHash(tag: string, msg: Uint8Array): Uint8Array {
  const t = sha256(utf8(tag));
  return sha256(concat(t, t, msg));
}

/** BIP341 key-path sighash for SIGHASH_DEFAULT (0x00) or SIGHASH_ALL (0x01). */
export function sighashTaprootKeyPath(
  tx: ParsedTx,
  idx: number,
  prevouts: { amount: bigint; script: Uint8Array }[],
  hashType: number,
): Uint8Array {
  if (hashType !== 0x00 && hashType !== 0x01) throw new Error("Only SIGHASH_DEFAULT/ALL is used by this tool");
  const shaPrevouts = sha256(concat(...tx.inputs.map((i) => concat(i.prevTxid, le(i.prevVout, 4)))));
  const shaAmounts = sha256(concat(...prevouts.map((p) => le(p.amount, 8))));
  const shaScripts = sha256(concat(...prevouts.map((p) => concat(encodeVarInt(p.script.length), p.script))));
  const shaSequences = sha256(concat(...tx.inputs.map((i) => le(i.sequence, 4))));
  const shaOutputs = sha256(serOutputs(tx));
  const msg = concat(
    new Uint8Array([0x00, hashType]),
    le(tx.version, 4),
    le(tx.locktime, 4),
    shaPrevouts,
    shaAmounts,
    shaScripts,
    shaSequences,
    shaOutputs,
    new Uint8Array([0x00]),
    le(idx, 4),
  );
  return taggedHash("TapSighash", msg);
}

export function verifyEcdsa(derWithHashType: Uint8Array, msg: Uint8Array, pub: Uint8Array): boolean {
  try {
    const der = derWithHashType.slice(0, -1);
    return secp256k1.verify(der, msg, pub, { prehash: false, format: "der", lowS: true });
  } catch {
    return false;
  }
}

export function verifySchnorr(sig: Uint8Array, msg: Uint8Array, xOnly: Uint8Array): boolean {
  try {
    return schnorr.verify(sig.slice(0, 64), msg, xOnly);
  } catch {
    return false;
  }
}
