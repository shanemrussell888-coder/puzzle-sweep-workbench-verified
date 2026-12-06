/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Self-test suite. Runs in the browser (the app's "Self-test" panel) and from the
 * command line (`pnpm --filter @workspace/btc-core test`). Verifies the embedded
 * puzzle dataset mathematically and checks the crypto against published test vectors.
 */
import type { CheckResult } from "./types";
import { PUZZLES } from "./puzzles";
import { deriveKey, parsePrivateKey } from "./keys";
import { validateAddress } from "./address";
import { buildSweepTransaction } from "./tx";
import { decodeTransaction } from "./decode";
import { annotateRawTx } from "./annotate";
import { parseBtcAmount, parseFeeRate } from "./amount";
import { base58checkEncode, bytesToHex, concat, hash160, hexToBytes } from "./util";

export interface SelfTestReport {
  passed: number;
  failed: number;
  results: CheckResult[];
}

export async function runSelfTest(opts: { includeBip38?: boolean } = {}): Promise<SelfTestReport> {
  const results: CheckResult[] = [];
  const t = (id: string, label: string, ok: boolean, detail: string) =>
    results.push({ id, label, status: ok ? "pass" : "fail", detail });
  const safe = async (id: string, label: string, fn: () => Promise<[boolean, string]> | [boolean, string]) => {
    try {
      const [ok, d] = await fn();
      t(id, label, ok, d);
    } catch (e) {
      t(id, label, false, e instanceof Error ? e.message : String(e));
    }
  };

  // 1. Puzzle dataset integrity
  await safe("puzzle-count", "Puzzle dataset has 160 entries in order", () => [
    PUZZLES.length === 160 && PUZZLES.every((p, i) => p.number === i + 1),
    `${PUZZLES.length} entries`,
  ]);
  await safe("puzzle-keys", "Every published puzzle key derives its puzzle address", () => {
    const bad: number[] = [];
    let n = 0;
    for (const p of PUZZLES) {
      if (!p.privateKeyHex) continue;
      n++;
      const k = deriveKey(p.privateKeyHex);
      if (k.addresses[0]!.address !== p.address || k.bitLength !== p.bits) bad.push(p.number);
      if (p.publicKeyHex && p.publicKeyHex.toLowerCase() !== k.publicKeyCompressed) bad.push(p.number);
    }
    return [bad.length === 0, bad.length ? `Mismatch for puzzle(s) ${bad.join(", ")}` : `${n} solved keys verified (address + bit length)`];
  });
  await safe("puzzle-pubkeys", "Every exposed public key hashes to its puzzle address", () => {
    const bad: number[] = [];
    let n = 0;
    for (const p of PUZZLES) {
      if (!p.publicKeyHex) continue;
      n++;
      const a = base58checkEncode(concat(new Uint8Array([0]), hash160(hexToBytes(p.publicKeyHex))));
      if (a !== p.address) bad.push(p.number);
    }
    return [bad.length === 0, bad.length ? `Mismatch for puzzle(s) ${bad.join(", ")}` : `${n} public keys verified`];
  });

  // 2. Known test vectors (key = 1)
  const one = deriveKey("1");
  const vec: [string, string, string][] = [
    ["wif-c", one.wifCompressed, "KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn"],
    ["wif-u", one.wifUncompressed, "5HpHagT65TZzG1PH3CSu63k8DbpvD8s5ip4nEB3kEsreAnchuDf"],
    ["p2pkh", one.addresses[0]!.address, "1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH"],
    ["p2pkh-u", one.addresses[1]!.address, "1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm"],
    ["p2wpkh", one.addresses[2]!.address, "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4"],
  ];
  for (const [id, got, want] of vec) await safe(`vec-${id}`, `Test vector: key 1 → ${id}`, () => [got === want, got]);

  await safe("mini", "Mini private key test vector", async () => {
    const r = await parsePrivateKey("S6c56bnXQiBjk9mqSYE7ykVQ7NzrRy", { format: "mini" });
    const k = r.interpretations[0]?.key;
    return [k?.privateKeyHex === "4c7a9640c72dc2099f23715d0c8a0d8a35f8906e3cab61dd3f78b67bf887c9ab", k?.privateKeyHex ?? r.errors.join("; ")];
  });
  if (opts.includeBip38 !== false) {
    await safe("bip38", "BIP38 decryption test vector (uncompressed)", async () => {
      const r = await parsePrivateKey("6PRVWUbkzzsbcVac2qwfssoUJAN1Xhrg6bNk8J7Nzm5H7kxEbn2Nh2ZoGg", { format: "bip38", bip38Passphrase: "TestingOneTwoThree" });
      const k = r.interpretations[0]?.key;
      return [k?.wifUncompressed === "5KN7MzqK5wt2TP1fQCYyHBtDrXdJuXbUzm4A9rKAteGu3Qi5CVR", k?.wifUncompressed ?? r.errors.join("; ")];
    });
    await safe("bip38-c", "BIP38 decryption test vector (compressed)", async () => {
      const r = await parsePrivateKey("6PYNKZ1EAgYgmQfmNVamxyXVWHzK5s6DGhwP4J5o44cvXdoY7sRzhtpUeo", { format: "bip38", bip38Passphrase: "TestingOneTwoThree" });
      const k = r.interpretations[0]?.key;
      return [k?.wifCompressed === "L44B5gGEpqEDRS9vVPz7QT35jcBG2r3CZwSwQ4fCewXAhAhqGVpP", k?.wifCompressed ?? r.errors.join("; ")];
    });
  }

  await safe("wif-typo", "WIF with a typo is rejected", async () => {
    const r = await parsePrivateKey("KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWm");
    return [!r.ok && r.interpretations.length === 0, r.errors[0] ?? "accepted!"];
  });
  await safe("puzzle-detect", "Puzzle key in decimal is recognised", async () => {
    const r = await parsePrivateKey("8"); // puzzle #4 key = 8
    const i = r.interpretations[r.recommendedIndex ?? 0];
    return [i?.puzzleMatch?.puzzle.number === 4, `matched puzzle #${i?.puzzleMatch?.puzzle.number ?? "none"}`];
  });

  // 3. Address validation
  await safe("addr-ok", "Valid addresses accepted", () => {
    const list = ["1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH", "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy", "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0"];
    const bad = list.filter((a) => !validateAddress(a).valid);
    return [bad.length === 0, bad.length ? `Rejected: ${bad.join(", ")}` : `${list.length} addresses`];
  });
  await safe("addr-bad", "Invalid addresses rejected", () => {
    const list = ["1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMJ", "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5", "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx", "bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", ""];
    const acc = list.filter((a) => validateAddress(a).valid);
    return [acc.length === 0, acc.length ? `Accepted: ${acc.join(", ")}` : `${list.length} rejected`];
  });

  // 4. Amount / fee parsing
  await safe("amount", "BTC amounts parsed exactly", () => {
    const a = parseBtcAmount("20999999.99999999");
    const b = parseBtcAmount("0.000000001");
    return [a.sats === "2099999999999999" && !b.ok && !parseFeeRate("0").ok, `${a.sats}`];
  });

  // 5. Build + independently verify a transaction for every input type
  const priv = "0000000000000000000000000000000000000000000000000000000000000001";
  for (const a of one.addresses) {
    await safe(`build-${a.type}`, `Build & verify sweep from ${a.label}`, () => {
      const r = buildSweepTransaction({
        privateKeyHex: priv,
        utxos: [{ txid: "a".repeat(64), vout: 0, valueSats: "100000", scriptPubKeyHex: a.scriptPubKeyHex }],
        mode: "sweep",
        destinationAddress: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq",
        feeMode: "rate",
        feeRateSatVb: 7,
        rbf: false,
      });
      const fails = r.checks.filter((c) => c.status === "fail").map((c) => c.label);
      return [r.ok && fails.length === 0 && (r.tx?.feeRateSatVb ?? 0) >= 7, r.ok ? `${r.tx!.vsize} vB @ ${r.tx!.feeRateSatVb} sat/vB` : [...r.errors, ...fails].join("; ")];
    });
  }

  // 6. Prev-tx hash verification path: create a funding tx, then spend it with full prevTxHex.
  await safe("build-prevtx", "Build with hash-verified previous transaction", () => {
    const fund = buildSweepTransaction({
      privateKeyHex: priv,
      utxos: [{ txid: "b".repeat(64), vout: 1, valueSats: "500000", scriptPubKeyHex: one.addresses[0]!.scriptPubKeyHex }],
      mode: "sweep",
      destinationAddress: one.addresses[0]!.address,
      feeMode: "absolute",
      absoluteFeeSats: "1000",
      rbf: true,
    });
    if (!fund.tx) return [false, fund.errors.join("; ")];
    const r = buildSweepTransaction({
      privateKeyHex: priv,
      utxos: [{ txid: fund.tx.txid, vout: 0, valueSats: "499000", prevTxHex: fund.tx.hex }],
      mode: "send",
      amountSats: "200000",
      changeAddress: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq",
      destinationAddress: "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy",
      feeMode: "rate",
      feeRateSatVb: 3.5,
      rbf: true,
      locktime: 900000,
    });
    return [r.ok && r.tx?.outputs.length === 2, r.ok ? `txid ${r.tx!.txid.slice(0, 16)}…` : r.errors.join("; ")];
  });
  await safe("prevtx-tamper", "Tampered previous transaction is rejected", () => {
    const r = buildSweepTransaction({
      privateKeyHex: priv,
      utxos: [{ txid: "c".repeat(64), vout: 0, valueSats: "1000", prevTxHex: "0200000001" + "00".repeat(36) + "00ffffffff01e803000000000000" + "19" + one.addresses[0]!.scriptPubKeyHex.slice(2) + "00000000" }],
      mode: "sweep",
      destinationAddress: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq",
      feeMode: "rate",
      feeRateSatVb: 1,
      rbf: false,
    });
    return [!r.ok, r.errors[0] ?? "accepted!"];
  });

  // 7. Decoder on a real mainnet transaction (puzzle funding top-up excerpt is large; use a minimal known tx)
  await safe("decode", "Decoder round-trips byte offsets", () => {
    const fund = buildSweepTransaction({
      privateKeyHex: priv,
      utxos: [{ txid: "d".repeat(64), vout: 0, valueSats: "100000", scriptPubKeyHex: one.addresses[2]!.scriptPubKeyHex }],
      mode: "sweep",
      destinationAddress: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq",
      feeMode: "rate",
      feeRateSatVb: 2,
      rbf: false,
    });
    if (!fund.tx) return [false, fund.errors.join("; ")];
    const d = decodeTransaction(fund.tx.hex);
    const joined = d.fields.map((f) => f.hex).join("");
    return [d.ok && joined === fund.tx.hex, `${d.fields.length} fields cover all ${fund.tx.sizeBytes} bytes`];
  });

  // 8. Annotated raw view: every byte labelled and rebuilds exactly, for every input type
  await safe("annotate", "Annotated raw tx covers every byte (all address types)", () => {
    const notes: string[] = [];
    for (const a of one.addresses) {
      const b = buildSweepTransaction({
        privateKeyHex: priv,
        utxos: [{ txid: "e".repeat(64), vout: 1, valueSats: "100000", scriptPubKeyHex: a.scriptPubKeyHex }],
        mode: "sweep",
        destinationAddress: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq",
        feeMode: "rate",
        feeRateSatVb: 2,
        rbf: false,
      });
      if (!b.tx) return [false, a.type + ": " + b.errors.join("; ")];
      const an = annotateRawTx(b.tx.hex);
      if (!an.ok) return [false, a.type + ": " + (an.error ?? an.checks.filter((c) => c.status === "fail").map((c) => c.label).join(", "))];
      notes.push(a.type + " " + an.segments.length);
    }
    return [true, notes.join(", ") + " parts"];
  });

  void bytesToHex;
  const failed = results.filter((r) => r.status === "fail").length;
  return { passed: results.length - failed, failed, results };
}
