/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Builds, signs and independently re-verifies a sweep/send transaction.
 * Signing uses @scure/btc-signer; verification uses a separate parser and
 * separate sighash code (decode.ts / sighash.ts) so that a bug in one
 * implementation cannot silently produce a bad transaction.
 */
import * as btc from "@scure/btc-signer";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import type { AddressType, BuildResult, CheckResult, DerivedKey, SweepParams, TxOutputSummary } from "./types";
import { deriveKey } from "./keys";
import { validateAddress } from "./address";
import { resolveUtxo, type ResolvedUtxo } from "./utxo";
import { decodeTransaction, parseTx, txidOf, type ParsedTx } from "./decode";
import { sighashBip143, sighashLegacy, sighashTaprootKeyPath, verifyEcdsa, verifySchnorr } from "./sighash";
import { formatBtc, formatSats } from "./amount";
import { bytesToHex, concat, equalBytes, hexToBytes } from "./util";

/** Guards against fat-finger fees unless the user explicitly opts in to a high (anti-front-running) fee. */
export const ABSURD_FEE_RATE_SAT_VB = 2000;
export const ABSURD_FEE_FRACTION = 0.25;

interface Plan {
  utxos: (ResolvedUtxo & { type: AddressType })[];
  outputs: { script: Uint8Array; value: bigint; address: string; role: "destination" | "change" }[];
  sequence: number;
  locktime: number;
}

function signOnce(plan: Plan, key: DerivedKey): { hex: string; libTxid: string; libVsize: number; libFee: bigint } {
  const priv = hexToBytes(key.privateKeyHex);
  const pubC = hexToBytes(key.publicKeyCompressed);
  const pubU = hexToBytes(key.publicKeyUncompressed);
  const tx = new btc.Transaction({
    version: 2,
    lockTime: plan.locktime,
    allowLegacyWitnessUtxo: true,
    lowR: true,
  });
  for (const u of plan.utxos) {
    const base = { txid: u.txid, index: u.vout, sequence: plan.sequence };
    switch (u.type) {
      case "p2pkh-compressed":
      case "p2pkh-uncompressed":
        if (u.prevTx) tx.addInput({ ...base, nonWitnessUtxo: u.prevTx });
        else tx.addInput({ ...base, witnessUtxo: { script: u.script, amount: u.value } });
        break;
      case "p2wpkh":
        tx.addInput({ ...base, witnessUtxo: { script: u.script, amount: u.value } });
        break;
      case "p2sh-p2wpkh":
        tx.addInput({
          ...base,
          witnessUtxo: { script: u.script, amount: u.value },
          redeemScript: concat(new Uint8Array([0x00, 0x14]), hexToBytes(key.hash160Compressed)),
        });
        break;
      case "p2tr":
        tx.addInput({ ...base, witnessUtxo: { script: u.script, amount: u.value }, tapInternalKey: hexToBytes(key.xOnlyPublicKey) });
        break;
    }
  }
  for (const o of plan.outputs) tx.addOutput({ script: o.script, amount: o.value });

  // Uncompressed legacy inputs: the library only signs with compressed keys, so sign these
  // explicitly with the legacy sighash and attach the signature as a partial signature.
  let unsigned: ParsedTx | null = null;
  plan.utxos.forEach((u, i) => {
    if (u.type === "p2pkh-uncompressed") {
      unsigned ??= parseTx(tx.unsignedTx);
      const h = sighashLegacy(unsigned, i, u.script, 0x01);
      const sig = secp256k1.sign(h, priv, { prehash: false, format: "der", lowS: true });
      tx.updateInput(i, { partialSig: [[pubU, concat(sig, new Uint8Array([0x01]))]] }, true);
    } else {
      tx.signIdx(priv, i);
    }
  });
  void pubC;
  tx.finalize();
  return { hex: tx.hex, libTxid: tx.id, libVsize: tx.vsize, libFee: tx.fee };
}

/** Verify every signature in the signed tx with independently computed sighashes. */
function verifySignatures(p: ParsedTx, plan: Plan, key: DerivedKey): CheckResult[] {
  const checks: CheckResult[] = [];
  const pubC = hexToBytes(key.publicKeyCompressed);
  const pubU = hexToBytes(key.publicKeyUncompressed);
  const pkhScript = (h: string) => concat(new Uint8Array([0x76, 0xa9, 0x14]), hexToBytes(h), new Uint8Array([0x88, 0xac]));
  const prevouts = plan.utxos.map((u) => ({ amount: u.value, script: u.script }));
  p.inputs.forEach((inp, i) => {
    const u = plan.utxos[i]!;
    let ok = false;
    let detail = "";
    try {
      if (u.type === "p2pkh-compressed" || u.type === "p2pkh-uncompressed") {
        const pub = u.type === "p2pkh-compressed" ? pubC : pubU;
        const pushes = [] as Uint8Array[];
        let j = 0;
        const s = inp.scriptSig;
        while (j < s.length) {
          const l = s[j]!;
          pushes.push(s.slice(j + 1, j + 1 + l));
          j += 1 + l;
        }
        const [sig, pk] = pushes;
        if (!sig || !pk || !equalBytes(pk, pub)) throw new Error("scriptSig does not contain the expected public key");
        if (sig[sig.length - 1] !== 0x01) throw new Error("Sighash type is not SIGHASH_ALL");
        ok = verifyEcdsa(sig, sighashLegacy(p, i, u.script, 0x01), pub);
        detail = "Legacy ECDSA signature verified with an independent sighash computation";
      } else if (u.type === "p2wpkh" || u.type === "p2sh-p2wpkh") {
        const [sig, pk] = inp.witness;
        if (!sig || !pk || !equalBytes(pk, pubC)) throw new Error("Witness does not contain the expected public key");
        if (sig[sig.length - 1] !== 0x01) throw new Error("Sighash type is not SIGHASH_ALL");
        if (u.type === "p2sh-p2wpkh") {
          const redeem = concat(new Uint8Array([0x00, 0x14]), hexToBytes(key.hash160Compressed));
          if (!equalBytes(inp.scriptSig, concat(new Uint8Array([redeem.length]), redeem)))
            throw new Error("scriptSig does not push the expected P2WPKH redeem script");
        } else if (inp.scriptSig.length !== 0) throw new Error("Native SegWit input must have an empty scriptSig");
        ok = verifyEcdsa(sig, sighashBip143(p, i, pkhScript(key.hash160Compressed), u.value, 0x01), pubC);
        detail = "SegWit v0 (BIP143) ECDSA signature verified independently — commits to the input amount";
      } else if (u.type === "p2tr") {
        const [sig] = inp.witness;
        if (!sig || inp.witness.length !== 1) throw new Error("Taproot key-path witness must contain exactly one signature");
        const ht = sig.length === 64 ? 0x00 : sig[64]!;
        ok = verifySchnorr(sig, sighashTaprootKeyPath(p, i, prevouts, ht), u.script.slice(2));
        detail = "Taproot (BIP341) Schnorr signature verified independently against the tweaked output key";
      }
    } catch (e) {
      ok = false;
      detail = e instanceof Error ? e.message : String(e);
    }
    checks.push({
      id: `sig-${i}`,
      label: `Input #${i} signature`,
      status: ok ? "pass" : "fail",
      detail: ok ? detail : `Signature verification FAILED: ${detail || "invalid signature"}`,
    });
  });
  return checks;
}

export function buildSweepTransaction(params: SweepParams): BuildResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const checks: CheckResult[] = [];
  const result = (): BuildResult => ({ ok: false, errors, warnings, checks, tx: null });

  // ---- key
  let key: DerivedKey;
  try {
    key = deriveKey(params.privateKeyHex);
  } catch (e) {
    errors.push(`Private key: ${e instanceof Error ? e.message : String(e)}`);
    return result();
  }

  // ---- destination
  const dest = validateAddress(params.destinationAddress);
  if (!dest.valid || !dest.scriptPubKeyHex) {
    errors.push(...dest.errors.map((e) => `Receiving address: ${e}`));
    if (dest.errors.length === 0) errors.push("Receiving address is invalid");
  } else {
    checks.push({ id: "dest", label: "Receiving address", status: "pass", detail: `${dest.typeLabel}` });
    warnings.push(...dest.warnings.map((w) => `Receiving address: ${w}`));
  }
  if (dest.valid && key.addresses.some((a) => a.address === params.destinationAddress.trim())) {
    warnings.push("The receiving address belongs to the same (now exposed) key. Send to a fresh address from a wallet only you control.");
    checks.push({ id: "dest-self", label: "Receiving address is a fresh wallet", status: "warn", detail: "Destination is controlled by the key being swept" });
  }

  // ---- utxos
  if (!params.utxos.length) errors.push("Add at least one coin (UTXO) to spend");
  const seen = new Set<string>();
  const resolved: Plan["utxos"] = [];
  params.utxos.forEach((u, i) => {
    const op = `${u.txid?.trim().toLowerCase()}:${u.vout}`;
    if (seen.has(op)) {
      errors.push(`Coin #${i + 1}: duplicate of an earlier coin (${op})`);
      return;
    }
    seen.add(op);
    const r = resolveUtxo(u, key);
    if (!r.validation.ok || !r.resolved || !r.validation.matchedAddressType) {
      errors.push(...r.validation.errors.map((e) => `Coin #${i + 1}: ${e}`));
      return;
    }
    if (u.confirmed === false) warnings.push(`Coin #${i + 1} is unconfirmed.`);
    resolved.push({ ...r.resolved, type: r.validation.matchedAddressType });
  });
  if (resolved.length === params.utxos.length && resolved.length > 0)
    checks.push({ id: "utxos", label: "Coins validated", status: "pass", detail: `${resolved.length} coin(s), each locked to this key` });
  if (resolved.length > 1000) errors.push("Too many inputs for one transaction (max 1000)");

  // ---- fee input
  let rate = 0;
  let absFee: bigint | null = null;
  if (params.feeMode === "rate") {
    const r = params.feeRateSatVb;
    if (r === undefined || !Number.isFinite(r) || r < 0.1) errors.push("Fee rate must be at least 0.1 sat/vB");
    else rate = r;
  } else {
    if (!params.absoluteFeeSats || !/^\d+$/.test(params.absoluteFeeSats.trim())) errors.push("Fee must be a whole number of satoshis");
    else absFee = BigInt(params.absoluteFeeSats.trim());
  }

  // ---- locktime / sequence
  const locktime = params.locktime ?? 0;
  if (!Number.isInteger(locktime) || locktime < 0 || locktime > 0xffffffff) errors.push("Lock time must be a whole number between 0 and 4,294,967,295");
  if (locktime >= 500_000_000) warnings.push("Lock time is a Unix timestamp; the transaction cannot be mined before that time.");
  const sequence = params.rbf ? 0xfffffffd : locktime > 0 ? 0xfffffffe : 0xffffffff;

  // ---- send-mode amount / change
  let sendAmount: bigint | null = null;
  let change: ReturnType<typeof validateAddress> | null = null;
  if (params.mode === "send") {
    if (!params.amountSats || !/^\d+$/.test(params.amountSats.trim())) errors.push("Amount to send must be a whole number of satoshis");
    else sendAmount = BigInt(params.amountSats.trim());
    if (params.changeAddress && params.changeAddress.trim()) {
      change = validateAddress(params.changeAddress);
      if (!change.valid) errors.push(...change.errors.map((e) => `Change address: ${e}`));
      if (change.valid && key.addresses.some((a) => a.address === params.changeAddress!.trim()))
        warnings.push("Change goes back to the exposed key — anyone who also finds the key can take it. Use a fresh change address.");
    }
  }

  if (errors.length) return result();

  const totalIn = resolved.reduce((a, u) => a + u.value, 0n);
  const destScript = hexToBytes(dest.scriptPubKeyHex!);
  const destDust = BigInt(dest.dustLimitSats ?? "546");

  const makePlan = (fee: bigint): Plan | string => {
    const outputs: Plan["outputs"] = [];
    if (params.mode === "sweep") {
      const v = totalIn - fee;
      if (v < destDust) return `After a fee of about ${formatSats(fee)} sats (estimated from the largest possible transaction size, before signing) only ${formatSats(v < 0n ? 0n : v)} sats would remain — below the ${destDust} sat dust limit`;
      outputs.push({ script: destScript, value: v, address: params.destinationAddress.trim(), role: "destination" });
    } else {
      const amt = sendAmount!;
      if (amt < destDust) return `Amount is below the ${destDust} sat dust limit for this address type`;
      const rest = totalIn - amt - fee;
      if (rest < 0n) return `Insufficient funds: need ${formatSats(amt + fee)} sats (amount + fee), have ${formatSats(totalIn)}`;
      outputs.push({ script: destScript, value: amt, address: params.destinationAddress.trim(), role: "destination" });
      if (rest > 0n) {
        const cd = change ? BigInt(change.dustLimitSats ?? "546") : 0n;
        if (change && rest >= cd)
          outputs.push({ script: hexToBytes(change.scriptPubKeyHex!), value: rest, address: params.changeAddress!.trim(), role: "change" });
        else if (!change && rest > 0n && rest >= 546n)
          return `There would be ${formatSats(rest)} sats of change. Enter a change address, or use Sweep mode to send everything.`;
      }
    }
    return { utxos: resolved, outputs, sequence, locktime };
  };

  // ---- iterate fee until achieved rate ≥ target
  let fee = absFee ?? BigInt(Math.ceil(rate * (10 + resolved.length * 150 + 2 * 43)));
  let signed: ReturnType<typeof signOnce> | null = null;
  let plan: Plan | null = null;
  for (let iter = 0; iter < 8; iter++) {
    const pl = makePlan(fee);
    if (typeof pl === "string") {
      errors.push(pl);
      return result();
    }
    try {
      signed = signOnce(pl, key);
    } catch (e) {
      errors.push(`Signing failed: ${e instanceof Error ? e.message : String(e)}`);
      return result();
    }
    plan = pl;
    if (absFee !== null) break;
    const need = BigInt(Math.ceil(rate * signed.libVsize));
    const planFee = totalIn - pl.outputs.reduce((a, o) => a + o.value, 0n);
    if (planFee >= need && (planFee - need <= 2n || iter >= 3)) break;
    fee = need;
  }
  if (!signed || !plan) {
    errors.push("Could not build the transaction");
    return result();
  }

  // ---- independent verification
  let p: ParsedTx;
  try {
    p = parseTx(hexToBytes(signed.hex));
    checks.push({ id: "parse", label: "Independent parser", status: "pass", detail: "Signed transaction parses cleanly with a separate byte-level parser" });
  } catch (e) {
    errors.push(`Independent parser rejected the signed transaction: ${e instanceof Error ? e.message : String(e)}`);
    checks.push({ id: "parse", label: "Independent parser", status: "fail", detail: String(e) });
    return result();
  }
  const myTxid = txidOf(p);
  checks.push({
    id: "txid",
    label: "TXID agreement",
    status: myTxid === signed.libTxid ? "pass" : "fail",
    detail: myTxid === signed.libTxid ? "Both implementations compute the same TXID" : `Mismatch: ${myTxid} vs ${signed.libTxid}`,
  });

  // inputs match the plan exactly
  const inputsOk =
    p.inputs.length === plan.utxos.length &&
    p.inputs.every((inp, i) => bytesToHex(inp.prevTxid.slice().reverse()) === plan!.utxos[i]!.txid && inp.prevVout === plan!.utxos[i]!.vout && inp.sequence === sequence);
  checks.push({ id: "inputs", label: "Inputs match your coins", status: inputsOk ? "pass" : "fail", detail: inputsOk ? `${p.inputs.length} input(s), outpoints and sequence exact` : "Inputs differ from the coins you selected" });

  // outputs match exactly — no hidden outputs
  const outsOk =
    p.outputs.length === plan.outputs.length &&
    p.outputs.every((o, i) => o.value === plan!.outputs[i]!.value && equalBytes(o.script, plan!.outputs[i]!.script));
  checks.push({ id: "outputs", label: "Outputs match exactly (no hidden outputs)", status: outsOk ? "pass" : "fail", detail: outsOk ? `${p.outputs.length} output(s): every address and amount verified` : "Outputs differ from what you requested" });

  const totalOut = p.outputs.reduce((a, o) => a + o.value, 0n);
  const feeSats = totalIn - totalOut;
  const balOk = feeSats > 0n && feeSats === signed.libFee;
  checks.push({ id: "balance", label: "Inputs − outputs = fee", status: balOk ? "pass" : "fail", detail: `${formatSats(totalIn)} − ${formatSats(totalOut)} = ${formatSats(feeSats)} sats` });

  const weight = p.stripped.length * 3 + p.raw.length;
  const vsize = Math.ceil(weight / 4);
  checks.push({ id: "vsize", label: "Virtual size agreement", status: vsize === signed.libVsize ? "pass" : "fail", detail: `${vsize} vB (both implementations)` });
  if (weight > 400_000) errors.push("Transaction exceeds the 400,000 weight-unit standardness limit");

  checks.push(...verifySignatures(p, plan, key));

  const achieved = Number(feeSats) / vsize;
  if (absFee === null) {
    const ok = achieved + 1e-9 >= rate;
    checks.push({ id: "rate", label: "Fee rate achieved", status: ok ? "pass" : "fail", detail: `${achieved.toFixed(2)} sat/vB (target ${rate})` });
  } else checks.push({ id: "rate", label: "Fee rate", status: "info", detail: `${achieved.toFixed(2)} sat/vB from a fixed fee of ${formatSats(feeSats)} sats` });
  if (achieved < 1) warnings.push("Fee rate below 1 sat/vB may not propagate.");

  // absurd-fee guard
  const highRate = achieved > ABSURD_FEE_RATE_SAT_VB;
  const highFrac = Number(feeSats) > Number(totalIn) * ABSURD_FEE_FRACTION;
  if ((highRate || highFrac) && !params.allowHighFee) {
    errors.push(
      `Fee of ${formatBtc(feeSats)} BTC (${achieved.toFixed(1)} sat/vB, ${((Number(feeSats) / Number(totalIn)) * 100).toFixed(1)}% of the funds) exceeds the safety limit. Tick "Allow high fee" if you are deliberately outbidding front-running bots.`,
    );
    checks.push({ id: "absurd", label: "High-fee safety guard", status: "fail", detail: "Fee exceeds the safety limit; explicit approval required" });
  } else if (highRate || highFrac) {
    checks.push({ id: "absurd", label: "High-fee safety guard", status: "warn", detail: "High fee explicitly approved" });
    warnings.push(`You are paying ${formatBtc(feeSats)} BTC in fees (${((Number(feeSats) / Number(totalIn)) * 100).toFixed(1)}% of the funds).`);
  } else checks.push({ id: "absurd", label: "High-fee safety guard", status: "pass", detail: `Fee is ${((Number(feeSats) / Number(totalIn)) * 100).toFixed(2)}% of the funds` });

  if (params.mode === "send" && totalIn - (sendAmount ?? 0n) - feeSats === 0n && plan.outputs.length === 1 && feeSats > BigInt(Math.ceil(rate * vsize)) + 2n)
    warnings.push("Leftover change was below the dust limit and was added to the fee.");

  checks.push({
    id: "rbf",
    label: "Replace-by-fee",
    status: "info",
    detail: params.rbf ? "Signalled — you can re-broadcast with a higher fee. So can anyone else who learns the key." : "Not signalled",
  });

  const breakdown = decodeTransaction(signed.hex);
  const failed = checks.some((c) => c.status === "fail");
  if (failed && !errors.length) errors.push("One or more integrity checks failed — the transaction was NOT released.");

  const outputs: TxOutputSummary[] = plan.outputs.map((o, i) => ({ index: i, address: o.address, valueSats: o.value.toString(), role: o.role }));
  if (errors.length) return { ok: false, errors, warnings, checks, tx: null };
  return {
    ok: true,
    errors,
    warnings,
    checks,
    tx: {
      hex: signed.hex,
      txid: myTxid,
      wtxid: breakdown.summary?.wtxid ?? myTxid,
      sizeBytes: p.raw.length,
      vsize,
      weight,
      feeSats: feeSats.toString(),
      feeRateSatVb: Math.round(achieved * 1000) / 1000,
      totalInSats: totalIn.toString(),
      totalOutSats: totalOut.toString(),
      outputs,
      rbf: params.rbf,
      locktime,
      breakdown,
    },
  };
}
