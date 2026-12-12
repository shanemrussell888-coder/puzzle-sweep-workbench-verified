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
import { cashaddrDecode, cashaddrEncode, convertAddress, convertPublicKey } from "./convert";
import { validateBsgsPublicKeys, validateKangarooPublicKeys, suggestedKangarooDpBits } from "./bsgs";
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

  // 10b. CashAddr spec vectors and fork address derivation
  await safe("convert-forks", "Address forks match CashAddr and Base58Check vectors", () => {
    // Official Bitcoin Cash CashAddr test vectors (hash160 = 76a04053bda0a88bda5177b86a15c3b29f559873)
    const vecHash = hexToBytes("76a04053bda0a88bda5177b86a15c3b29f559873");
    const bchP2pkh = cashaddrEncode("bitcoincash", "p2pkh", vecHash);
    const bchP2sh = cashaddrEncode("bitcoincash", "p2sh", vecHash);
    if (bchP2pkh !== "bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a") return [false, "BCH P2PKH vector mismatch: " + bchP2pkh];
    if (bchP2sh !== "bitcoincash:ppm2qsznhks23z7629mms6s4cwef74vcwvn0h829pq") return [false, "BCH P2SH vector mismatch: " + bchP2sh];
    const decBch = cashaddrDecode(bchP2pkh, "bitcoincash");
    if (!decBch.ok || decBch.type !== "p2pkh" || bytesToHex(decBch.hash20) !== "76a04053bda0a88bda5177b86a15c3b29f559873") return [false, "CashAddr decode mismatch"];
    if (cashaddrDecode(bchP2pkh.slice(0, -1) + "q", "bitcoincash").ok) return [false, "Corrupted CashAddr accepted"];
    if (!convertAddress(bchP2pkh.toUpperCase()).ok) return [false, "Uppercase CashAddr rejected"];
    const mixedCaseBch = bchP2pkh.replace("qpm", "Qpm");
    if (convertAddress(mixedCaseBch).ok || !convertAddress(mixedCaseBch).error?.toLowerCase().includes("case")) {
      return [false, "Mixed-case CashAddr was not clearly rejected"];
    }

    const fromLegacy = convertAddress("1BpEi6DfDAUFd7GtittLSdBeYJvcoaVggu");
    const forkById = (res: ReturnType<typeof convertAddress>, id: string) => res.forkResults.find((f) => f.id === id);
    if (forkById(fromLegacy, "bch-cashaddr")?.address !== bchP2pkh) return [false, "legacy → BCH mismatch"];
    if (!forkById(fromLegacy, "ecash-p2pkh")?.address?.startsWith("ecash:q")) return [false, "legacy → eCash P2PKH missing"];
    if (!forkById(fromLegacy, "ecash-p2sh")?.address?.startsWith("ecash:p")) return [false, "legacy → eCash P2SH missing"];
    if (!forkById(fromLegacy, "btg-legacy")?.address?.startsWith("G")) return [false, "legacy → BTG missing"];
    if (!forkById(fromLegacy, "ltc-legacy")?.address?.startsWith("L")) return [false, "legacy → LTC missing"];

    const vecP2sh = base58checkEncode(concat(new Uint8Array([0x05]), vecHash));
    const fromP2sh = convertAddress(vecP2sh);
    if (!fromP2sh.ok) return [false, "P2SH input rejected: " + fromP2sh.error];
    if (forkById(fromP2sh, "ecash-p2pkh")?.address !== null) return [false, "P2SH should not derive eCash P2PKH"];
    if (!forkById(fromP2sh, "ecash-p2sh")?.address?.startsWith("ecash:p")) return [false, "P2SH → eCash P2SH missing"];
    if (forkById(fromP2sh, "bch-cashaddr")?.address !== bchP2sh) return [false, "P2SH → BCH P2SH mismatch"];
    if (!forkById(fromP2sh, "btg-legacy")?.address?.startsWith("A")) return [false, "P2SH → BTG P2SH missing"];
    if (!forkById(fromP2sh, "ltc-legacy")?.address?.startsWith("M")) return [false, "P2SH → LTC P2SH missing"];
    if (fromP2sh.hash160 !== null || fromP2sh.results.find((r) => r.type === "p2pkh-compressed")?.relation !== "unknown") {
      return [false, "P2SH input was incorrectly treated as a single-key hash"];
    }
    if (forkById(fromP2sh, "bch-cashaddr")?.relation !== "same-hash" ||
        fromP2sh.testnetResults.find((r) => r.type === "p2sh-p2wpkh")?.relation !== "same-hash") {
      return [false, "P2SH conversions did not distinguish exact script-hash matches"];
    }

    // Every fork format shown by the converter can be pasted back in, including
    // P2SH forms whose script hash must not be confused with a public-key hash.
    const fromKeyFork = convertAddress(one.publicKeyCompressed);
    const p2pkhForkInputs = fromKeyFork.forkResults.map((f) => f.address).filter((a): a is string => Boolean(a));
    const p2shForkInputs = fromP2sh.forkResults.map((f) => f.address).filter((a): a is string => Boolean(a));
    const allForkInputs = [...p2pkhForkInputs, ...p2shForkInputs];
    for (const address of allForkInputs) {
      const roundTrip = convertAddress(address);
      if (!roundTrip.ok) return [false, "A displayed fork address did not round-trip"];
      if (!roundTrip.forkResults.some((f) => f.address === address && f.relation === "input")) {
        return [false, "A round-trip did not identify the exact input format"];
      }
      const malformed = address.slice(0, -1) + (address.endsWith("q") ? "p" : "q");
      const rejected = convertAddress(malformed);
      if (rejected.ok || !rejected.error || rejected.error.includes(malformed)) {
        return [false, "A malformed fork checksum was accepted or echoed"];
      }
    }
    const privateKeyInput = convertAddress(one.wifCompressed);
    if (privateKeyInput.ok || !privateKeyInput.error?.toLowerCase().includes("private key") || privateKeyInput.error.includes(one.wifCompressed)) {
      return [false, "A WIF-like private key was not rejected safely"];
    }
    const unsupportedVersion = base58checkEncode(concat(new Uint8Array([0x35]), vecHash));
    const unsupportedAddress = convertAddress(unsupportedVersion);
    if (unsupportedAddress.ok || !unsupportedAddress.error?.toLowerCase().includes("unknown") || unsupportedAddress.error.includes(unsupportedVersion)) {
      return [false, "An unsupported Base58 version was not rejected safely"];
    }

    const fromTaproot = convertAddress(one.addresses.find((a) => a.type === "p2tr")!.address);
    if (fromTaproot.forkResults.some((f) => f.address !== null)) return [false, "Taproot should not derive fork addresses"];
    if (!fromTaproot.testnetResults.find((t) => t.type === "p2tr")?.address?.startsWith("tb1p")) return [false, "Taproot → testnet tb1p missing"];

    // Testnet conversion from pubkey & round-trip from testnet legacy address
    const p1Pub = convertAddress(one.publicKeyCompressed);
    const tnLegacy = p1Pub.testnetResults.find((t) => t.type === "p2pkh-compressed")?.address;
    const tnSegwit = p1Pub.testnetResults.find((t) => t.type === "p2wpkh")?.address;
    const tnP2sh = p1Pub.testnetResults.find((t) => t.type === "p2sh-p2wpkh")?.address;
    const tnTap = p1Pub.testnetResults.find((t) => t.type === "p2tr")?.address;
    if (tnLegacy !== "mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r") return [false, "key 1 testnet P2PKH mismatch: " + tnLegacy];
    if (!tnSegwit?.startsWith("tb1q") || !tnP2sh?.startsWith("2") || !tnTap?.startsWith("tb1p")) return [false, "key 1 testnet forms incomplete"];
    const fromTn = convertAddress(tnLegacy);
    if (!fromTn.ok || fromTn.results.find((r) => r.type === "p2pkh-compressed")?.address !== "1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH") {
      return [false, "testnet → mainnet P2PKH conversion failed"];
    }

    return [true, "eCash, BCH, BTG and LTC P2PKH/P2SH inputs, malformed checksums, and Testnet verified"];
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

  // 12. BSGS public key & puzzle-range validator
  await safe("bsgs-validator", "BSGS public key & puzzle-range validator catches math and range issues", () => {
    const p135 = PUZZLES.find((p) => p.number === 135)!;
    const p40 = PUZZLES.find((p) => p.number === 40)!;
    const ok135 = validateBsgsPublicKeys(p135.publicKeyHex!, 135);
    if (!ok135.ok || ok135.fileName !== "p135_pub.txt" || !ok135.command.includes("-n 0x100000000000")) {
      return [false, "default Puzzle #135 failed"];
    }
    // Bounded -n for smaller puzzle #40
    const ok40 = validateBsgsPublicKeys(p40.publicKeyHex!, 40);
    if (!ok40.ok || ok40.fileName !== "p40_pub.txt" || !ok40.command.includes("-r 8000000000:ffffffffff") || ok40.subRangeHex === "0x100000000000") {
      return [false, "Puzzle #40 dynamic command / -n bound failed: " + ok40.command];
    }
    // Error classifications
    if (!validateBsgsPublicKeys("", 135).diagnostics.some((d) => d.code === "empty_input")) return [false, "empty not caught"];
    if (!validateBsgsPublicKeys("not-hex!!", 135).diagnostics.some((d) => d.code === "non_hex_characters")) return [false, "non-hex not caught"];
    if (!validateBsgsPublicKeys(p135.address, 135).diagnostics.some((d) => d.code === "bitcoin_address" && d.fixes.length > 0)) return [false, "address not caught"];
    if (!validateBsgsPublicKeys(one.wifCompressed, 135).diagnostics.some((d) => d.code === "wif_private_key")) return [false, "WIF not caught"];
    if (!validateBsgsPublicKeys(one.hash160Compressed, 135).diagnostics.some((d) => d.code === "hash160_input")) return [false, "HASH160 not caught"];
    const xonly = validateBsgsPublicKeys(p135.publicKeyHex!.slice(2), 135);
    if (!xonly.diagnostics.some((d) => d.code === "xonly_or_private_key" && d.fixes.length === 2)) return [false, "x-only parity fixes missing"];
    const prefixed = validateBsgsPublicKeys("0x" + p135.publicKeyHex!, 135);
    if (!prefixed.diagnostics.some((d) => d.code === "has_0x_prefix" && d.fixes.length === 1)) return [false, "0x prefix fix missing"];
    const uncompressed = validateBsgsPublicKeys(one.publicKeyUncompressed, 1);
    if (!uncompressed.diagnostics.some((d) => d.code === "uncompressed_pubkey" && d.fixes.length === 1)) return [false, "uncompressed compress fix missing"];
    if (!validateBsgsPublicKeys("02abcd", 135).diagnostics.some((d) => d.code === "wrong_length")) return [false, "wrong length not caught"];
    if (!validateBsgsPublicKeys("05" + "11".repeat(32), 135).diagnostics.some((d) => d.code === "invalid_prefix")) return [false, "invalid prefix not caught"];
    if (!validateBsgsPublicKeys("02" + "00".repeat(32), 135).diagnostics.some((d) => d.code === "invalid_curve_point")) return [false, "invalid curve point not caught"];
    // Duplicate, mismatch, Hash160-only, conflicting ranges
    if (!validateBsgsPublicKeys(p135.publicKeyHex! + "\n" + p135.publicKeyHex!, 135).diagnostics.some((d) => d.code === "duplicate_key")) return [false, "duplicate not caught"];
    if (!validateBsgsPublicKeys(p40.publicKeyHex!, 135).diagnostics.some((d) => d.code === "puzzle_pubkey_mismatch")) return [false, "puzzle mismatch not caught"];
    if (!validateBsgsPublicKeys(p135.publicKeyHex!, 71).diagnostics.some((d) => d.code === "hash160_only_puzzle")) return [false, "hash160-only puzzle not caught"];
    if (!validateBsgsPublicKeys(p40.publicKeyHex! + "\n" + p135.publicKeyHex!, 135).diagnostics.some((d) => d.code === "conflicting_puzzle_ranges")) return [false, "conflicting puzzle ranges not caught"];
    return [true, "all 15 BSGS math, format, duplicate and puzzle-range cases verified"];
  });

  // 13. Kangaroo public key validator & dynamic in.txt / -d DP command builder
  await safe("kangaroo-validator", "Kangaroo validator builds dynamic in.txt and auto-tuned -d CLI commands", () => {
    const p40 = PUZZLES.find((p) => p.number === 40)!;
    const p135 = PUZZLES.find((p) => p.number === 135)!;
    if (suggestedKangarooDpBits(40) !== 12 || suggestedKangarooDpBits(65) !== 15 || suggestedKangarooDpBits(135) !== 28 || suggestedKangarooDpBits(160) !== 30) {
      return [false, "suggestedKangarooDpBits thresholds mismatch"];
    }
    const ok40 = validateKangarooPublicKeys(p40.publicKeyHex!, 40);
    if (!ok40.ok || ok40.inFileName !== "p40_in.txt" || ok40.dpBits !== 12 || ok40.inFileContent !== `8000000000\nffffffffff\n${p40.publicKeyHex!.toLowerCase()}` || !ok40.command.includes("-d 12 -o p40_found.txt p40_in.txt")) {
      return [false, "default Puzzle #40 Kangaroo output mismatch: " + ok40.command];
    }
    const ok135 = validateKangarooPublicKeys(p135.publicKeyHex!, 135);
    if (!ok135.ok || ok135.inFileName !== "p135_in.txt" || ok135.dpBits !== 28 || !ok135.command.includes("-d 28 -o p135_found.txt p135_in.txt")) {
      return [false, "Puzzle #135 Kangaroo output mismatch: " + ok135.command];
    }
    const customKey = validateKangarooPublicKeys(one.publicKeyCompressed, 40);
    if (customKey.inFileName !== "custom_p40_in.txt" || !customKey.diagnostics.some((d) => d.code === "puzzle_pubkey_mismatch")) {
      return [false, "Puzzle #1 key on Puzzle #40 should flag mismatch and use custom_p40_in.txt"];
    }
    if (!validateKangarooPublicKeys("0x" + p40.publicKeyHex!, 40).diagnostics.some((d) => d.code === "has_0x_prefix" && d.fixes.length === 1)) {
      return [false, "Kangaroo 0x prefix fix missing"];
    }
    if (!validateKangarooPublicKeys(p40.publicKeyHex!, 71).diagnostics.some((d) => d.code === "hash160_only_puzzle")) {
      return [false, "Kangaroo Hash160-only puzzle not caught"];
    }
    return [true, "Kangaroo in.txt, -d DP tuning, and offline diagnostics verified"];
  });

  void bytesToHex;
  const failed = results.filter((r) => r.status === "fail").length;
  return { passed: results.length - failed, failed, results };
}
