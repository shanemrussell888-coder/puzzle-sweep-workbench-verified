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
import { deriveKey, encryptBip38, parsePrivateKey } from "./keys";
import { validateAddress } from "./address";
import { buildSweepTransaction } from "./tx";
import { decodeTransaction } from "./decode";
import { annotateRawTx } from "./annotate";
import { getPracticeKeys, getPracticeDestinations } from "./practice";
import { convertAddress, convertPublicKey } from "./convert";
import { decryptLocalData, encryptLocalData } from "./local-encryption";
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
    await safe("bip38-enc", "BIP38 encryption test vectors", async () => {
      const u = await encryptBip38("cbf4b9f70470856bb4f40f80b87edb90865997ffee6df315ab166d713af433a5", "TestingOneTwoThree", false);
      const c = await encryptBip38("cbf4b9f70470856bb4f40f80b87edb90865997ffee6df315ab166d713af433a5", "TestingOneTwoThree", true);
      const ok = u === "6PRVWUbkzzsbcVac2qwfssoUJAN1Xhrg6bNk8J7Nzm5H7kxEbn2Nh2ZoGg" && c === "6PYNKZ1EAgYgmQfmNVamxyXVWHzK5s6DGhwP4J5o44cvXdoY7sRzhtpUeo";
      return [ok, ok ? "uncompressed + compressed match BIP38 spec" : u + " / " + c];
    });
  }

  await safe("wif-typo", "WIF with a typo is rejected", async () => {
    const r = await parsePrivateKey("KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWm");
    return [!r.ok && r.interpretations.length === 0, r.errors[0] ?? "accepted!"];
  });
  await safe("local-encryption", "Local encryption round-trips and rejects wrong passwords or tampering", async () => {
    const pkg = await encryptLocalData("private key: abc123\nraw transaction: 01000000", "test-only passphrase");
    const roundTrip = await decryptLocalData(pkg, "test-only passphrase");
    let wrongPasswordRejected = false;
    try { await decryptLocalData(pkg, "wrong passphrase"); } catch { wrongPasswordRejected = true; }
    const tampered = { ...pkg, ciphertext: pkg.ciphertext.slice(0, -4) + "AAAA" };
    let tamperingRejected = false;
    try { await decryptLocalData(tampered, "test-only passphrase"); } catch { tamperingRejected = true; }
    return [roundTrip === "private key: abc123\nraw transaction: 01000000" && wrongPasswordRejected && tamperingRejected, "AES-GCM authenticated package; no plaintext stored"];
  });
  await safe("local-encryption-size", "Encryption handles its 2 MiB limit and refuses oversized or malformed packages", async () => {
    const text = "test data ".repeat(209716).slice(0, 2 * 1024 * 1024);
    const pkg = await encryptLocalData(text, "size-boundary-test-only");
    const roundTrip = await decryptLocalData(JSON.stringify(pkg), "size-boundary-test-only");
    let oversizedRejected = false;
    try { await encryptLocalData(text + "x", "size-boundary-test-only"); } catch { oversizedRejected = true; }
    let malformedRejected = false;
    try { await decryptLocalData({ ...pkg, ciphertext: "A=AA" }, "size-boundary-test-only"); } catch { malformedRejected = true; }
    return [roundTrip === text && oversizedRejected && malformedRejected, "maximum-size round trip; invalid Base64 and over-limit data rejected"];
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

  // 9. Practice keys: each parses in its own format and builds a valid, fully labelled sweep
  await safe("practice", "All 10 practice keys parse and sign a sweep", async () => {
    const dest = getPracticeDestinations().destination;
    const keys = getPracticeKeys();
    for (const p of keys) {
      const r = await parsePrivateKey(p.value, { format: p.format, bip38Passphrase: p.passphrase });
      const it = r.interpretations[r.recommendedIndex ?? 0];
      if (!it || it.checks.some((c) => c.status === "fail")) return [false, `#${p.id} ${p.formatLabel} did not parse: ${r.errors.join("; ")}`];
      const b = buildSweepTransaction({ privateKeyHex: it.key.privateKeyHex, utxos: p.coins.map((c) => ({ ...c, origin: "manual" as const })), mode: "sweep", destinationAddress: dest, feeMode: "rate", feeRateSatVb: 5, rbf: true });
      if (!b.ok || !b.tx) return [false, `#${p.id} build failed: ${b.errors.join("; ")}`];
      if (!annotateRawTx(b.tx.hex).ok) return [false, `#${p.id} annotation failed`];
    }
    return [keys.length === 10, `${keys.length} keys, every format parsed and signed`];
  });

  // 10. Address converter agrees with full key derivation
  await safe("convert", "Address converter matches key derivation", () => {
    const k = deriveKey("1d");
    const by = Object.fromEntries(k.addresses.map((a) => [a.type, a.address]));
    const fromPub = convertAddress(k.publicKeyCompressed);
    for (const r of fromPub.results) if (r.address !== by[r.type]) return [false, "pubkey → " + r.type + " differs"];
    const fromLegacy = convertAddress(by["p2pkh-compressed"]!);
    for (const t of ["p2wpkh", "p2sh-p2wpkh"] as const) if (fromLegacy.results.find((r) => r.type === t)?.address !== by[t]) return [false, "legacy → " + t + " differs"];
    const fromSegwit = convertAddress(by["p2wpkh"]!);
    for (const t of ["p2pkh-compressed", "p2sh-p2wpkh"] as const) if (fromSegwit.results.find((r) => r.type === t)?.address !== by[t]) return [false, "segwit → " + t + " differs"];
    if (convertAddress(by["p2tr"]!).results.some((r) => r.relation !== "input" && r.address)) return [false, "taproot should not derive others"];
    if (convertAddress("02" + "00".repeat(32)).ok) return [false, "invalid pubkey accepted"];
    return [true, "pubkey, legacy, SegWit and Taproot inputs checked"];
  });

  // 11. Public key form conversion round-trips
  await safe("pubforms", "Public key converts between compressed, uncompressed and x-only", () => {
    const k = deriveKey("3039");
    const a = convertPublicKey(k.publicKeyCompressed), b = convertPublicKey(k.publicKeyUncompressed);
    if (!a.ok || !b.ok) return [false, a.error ?? b.error ?? ""];
    if (a.uncompressed !== k.publicKeyUncompressed || b.compressed !== k.publicKeyCompressed || a.xOnly !== k.xOnlyPublicKey) return [false, "forms differ"];
    if (a.hash160Compressed !== k.hash160Compressed || a.hash160Uncompressed !== k.hash160Uncompressed) return [false, "hash160 differs"];
    const x = convertPublicKey(k.xOnlyPublicKey);
    if (!x.ok || x.compressed !== "02" + k.xOnlyPublicKey) return [false, "x-only should lift to even Y"];
    if (convertPublicKey("02" + "00".repeat(32)).ok) return [false, "invalid point accepted"];
    return [true, "3 forms + HASH160 match key derivation"];
  });

  void bytesToHex;
  const failed = results.filter((r) => r.status === "fail").length;
  return { passed: results.length - failed, failed, results };
}
