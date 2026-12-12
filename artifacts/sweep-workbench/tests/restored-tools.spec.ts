import { expect, test } from "@playwright/test";

const PUBLIC_KEY = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("psw.offlineMode", "1"));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-accept-terms").click();
});

test("the original theme settings, converters and practice tools remain reachable", async ({ page }) => {
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByTestId("button-settings").click();
  for (const mode of ["light", "dark", "system", "scheduled"]) {
    await expect(page.getByTestId(`button-theme-${mode}`)).toBeVisible();
  }
  await page.getByTestId("button-theme-light").click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.getByTestId("button-theme-dark").click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.keyboard.press("Escape");

  await page.getByTestId("nav-convert").click();
  await page.getByTestId("input-convert").fill(PUBLIC_KEY);
  await expect(page.getByTestId("panel-convert-result")).toContainText("1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH");
  await expect(page.getByTestId("section-convert-forks")).toBeVisible();
  await expect(page.getByTestId("text-convert-fork-ecash-p2pkh")).toContainText(/^ecash:q/);
  await expect(page.getByTestId("text-convert-fork-ecash-p2sh")).toContainText(/^ecash:p/);
  await expect(page.getByTestId("text-convert-fork-bch-cashaddr")).toContainText(/^bitcoincash:q/);
  await expect(page.getByTestId("text-convert-fork-btg-legacy")).toContainText(/^G/);
  await expect(page.getByTestId("text-convert-fork-ltc-legacy")).toContainText(/^L/);
  const orderedIds = await page.locator('[data-testid="panel-convert-result"] [data-testid^="convert-p2"], [data-testid="section-convert-forks"]').evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
  expect(orderedIds.indexOf("section-convert-forks")).toBe(orderedIds.indexOf("convert-p2sh-p2wpkh") + 1);
  await expect(page.getByTestId("section-convert-testnet")).toBeVisible();
  await expect(page.getByTestId("text-convert-testnet-p2pkh-compressed")).toHaveText("mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r");
  await expect(page.getByTestId("text-convert-testnet-p2wpkh")).toContainText(/^tb1q/);
  await expect(page.getByTestId("text-convert-testnet-p2sh-p2wpkh")).toContainText(/^2/);
  await expect(page.getByTestId("text-convert-testnet-p2tr")).toContainText(/^tb1p/);
  await page.getByTestId("example-testnet").click();
  await expect(page.getByTestId("text-convert-p2pkh-compressed")).toHaveText("1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH");
  await page.getByTestId("nav-keys").click();
  await expect(page.getByRole("heading", { name: "Key Converter Tool" })).toBeVisible();
  await page.getByTestId("tab-public").click();
  await page.getByTestId("input-pubkey").fill(PUBLIC_KEY);
  await expect(page.getByText(PUBLIC_KEY, { exact: true }).first()).toBeVisible();
  await page.getByTestId("nav-practice").click();
  await expect(page.getByRole("heading", { name: "Learn to sweep, safely" })).toBeVisible();
  await page.getByTestId("button-start-practice").click();
  await expect(page.getByTestId("panel-practice-builder")).toBeVisible();

  await page.getByTestId("nav-hunting").click();
  await expect(page.getByRole("heading", { name: "Private key hunting & tutorials" })).toBeVisible();
  await page.getByTestId("tab-hunt-keyhunt").click();
  await expect(page.getByText("1. Build KeyHunt from source (Linux / WSL2)")).toBeVisible();
  await page.getByTestId("tab-hunt-kangaroo").click();
  await expect(page.getByText("1. Build JeanLucPons/Kangaroo with CUDA (GPU)")).toBeVisible();
  await page.getByTestId("tab-hunt-builder").click();
  await expect(page.getByTestId("cmd-kangaroo-cli")).toContainText("p135_in.txt");
  await expect(page.getByTestId("cmd-keyhunt-bsgs")).toContainText("-m bsgs");
  await page.getByTestId("preset-puzzle-71").click();
  await expect(page.getByTestId("cmd-bitcrack")).toContainText("1PWo3JeB9jrGwfHDNpdGK54CRas7fsVzXU");
  await expect(page.getByTestId("cmd-keyhunt-address")).toContainText("-m address");
});

test("displayed fork addresses convert back locally while offline", async ({ page }) => {
  const apiRequests: string[] = [];
  const pageErrors: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) apiRequests.push(request.url());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.getByTestId("nav-convert").click();
  const input = page.getByTestId("input-convert");
  const result = page.getByTestId("panel-convert-result");
  await input.fill(PUBLIC_KEY);
  await expect(result).toBeVisible();

  const p2pkhInputs = [
    ["ecash-p2pkh", "eCash (XEC) CashAddr — P2PKH"],
    ["bch-cashaddr", "Bitcoin Cash (BCH) CashAddr — P2PKH"],
    ["btg-legacy", "Bitcoin Gold (BTG) Legacy P2PKH"],
    ["ltc-legacy", "Litecoin (LTC) Legacy P2PKH"],
  ] as const;
  for (const [id, label] of p2pkhInputs) {
    const address = (await page.getByTestId(`text-convert-fork-${id}`).textContent())!.trim();
    await input.fill(address);
    await expect(result).toContainText(label);
    await expect(page.getByTestId(`text-convert-fork-${id}`)).toHaveText(address);
  }

  // Use an ordinary P2SH address to obtain all displayed fork script-hash
  // forms, then verify each is recognized without guessing a single-key wallet.
  await input.fill("3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy");
  await expect(result).toBeVisible();
  await expect(page.getByTestId("text-convert-h160")).toHaveCount(0);
  await expect(page.getByTestId("convert-fork-bch-cashaddr")).toContainText("same hash, certain");
  const p2shInputs = [
    ["ecash-p2sh", "eCash (XEC) CashAddr — P2SH"],
    ["bch-cashaddr", "Bitcoin Cash (BCH) CashAddr — P2SH"],
    ["btg-legacy", "Bitcoin Gold (BTG) P2SH"],
    ["ltc-legacy", "Litecoin (LTC) P2SH"],
  ] as const;
  for (const [id, label] of p2shInputs) {
    const address = (await page.getByTestId(`text-convert-fork-${id}`).textContent())!.trim();
    await input.fill(address);
    await expect(result).toContainText(label);
    await expect(page.getByTestId("text-convert-h160")).toHaveCount(0);
    await expect(page.getByTestId(`text-convert-fork-${id}`)).toHaveText(address);
  }

  expect(apiRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("the XPOINT tab converts compressed and uncompressed public keys locally", async ({ page }) => {
  await page.getByTestId("nav-keys").click();
  await page.getByTestId("tab-xpoint").click();

  await page.getByTestId("input-xpoint").fill("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798");
  const output = page.getByTestId("xpoint-out-value");
  await expect(output).toHaveText("79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798");

  await page.getByTestId("input-xpoint").fill("0479be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8");
  await expect(output).toHaveText("79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798");

  await page.getByTestId("input-xpoint").fill("not a public key");
  await expect(page.getByText("A public key is written in hex: digits 0-9 and letters a-f only.")).toBeVisible();
});

test("restored worker encryption round-trips harmless data without an API request", async ({ page }) => {
  const plain = "RESTORE-CHECK-NONSECRET";
  const password = "restore-check-passphrase-2026";
  const apiRequests: string[] = [];
  const pageErrors: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) apiRequests.push(request.url());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.getByTestId("nav-encrypt").click();
  await page.getByTestId("input-encryption-data").fill(plain);
  await page.getByTestId("input-encryption-passphrase").fill(password);
  await page.getByTestId("input-encryption-confirm").fill(password);
  await page.getByTestId("button-run-encryption").click();
  const output = page.getByTestId("text-encryption-result");
  await expect(output).toBeVisible();
  const encrypted = (await output.textContent())!;
  expect(() => JSON.parse(encrypted)).not.toThrow();
  expect(encrypted).not.toContain(plain);
  expect(encrypted).not.toContain(password);
  await page.getByTestId("tab-decrypt").click();
  await page.getByTestId("input-encryption-data").fill(encrypted);
  await page.getByTestId("input-encryption-passphrase").fill(password);
  await page.getByTestId("button-run-encryption").click();
  await expect(page.getByTestId("button-reveal-decrypted")).toBeVisible();
  await expect(output).toHaveCount(0);
  await page.getByTestId("button-reveal-decrypted").click();
  await expect(output).toHaveText(plain);
  expect(apiRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("KeyHunt Step 3 dynamically validates BSGS public keys, applies fixes, and stays offline", async ({ page }) => {
  const apiRequests: string[] = [];
  const pageErrors: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) apiRequests.push(request.url());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.getByTestId("nav-hunting").click();
  await page.getByTestId("tab-hunt-keyhunt").click();

  const input = page.getByTestId("input-bsgs-pubkeys");
  const cmd = page.getByTestId("bsgs-dynamic-command");
  const select = page.getByTestId("select-bsgs-puzzle");

  // Default state: Puzzle #135
  const p135Pub = "02145d2611c823a396ef6712ce0f712f09b9b4f3135e3e0aa3230fb9b6d08d1e16";
  const p135Address = "16RGFo6hjq9ym6Pj7N5H7L1NR1rVPJyw2v";
  const uncompressedG = "0479be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8";
  const scalarOneWif = "KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn";
  await expect(input).toHaveValue(p135Pub);
  await expect(cmd).toContainText("-f p135_pub.txt");
  await expect(cmd).toContainText("-r 4000000000000000000000000000000000:7fffffffffffffffffffffffffffffffff");

  // Auto-sync when entering Puzzle #40's exposed pubkey
  const p40Pub = "03a2efa402fd5268400c77c20e574ba86409ededee7c4020e4b9f0edbee53de0d4";
  await input.fill(p40Pub);
  await expect(select).toHaveValue("40");
  await expect(cmd).toContainText("-f p40_pub.txt");
  await expect(cmd).toContainText("-r 8000000000:ffffffffff");
  await expect(cmd).not.toContainText("-n 0x100000000000");

  // Selecting a Hash160-only puzzle (#71) shows error diagnostic with one-click fix
  await select.selectOption("71");
  await expect(page.getByTestId("bsgs-diag-hash160_only_puzzle")).toBeVisible();
  await page.getByTestId("bsgs-fix-hash160_only_puzzle-0").click();
  await expect(select).toHaveValue("40");

  // 0x-prefixed key shows error and one-click strip fix
  await input.fill("0x" + p40Pub);
  await expect(page.getByTestId("bsgs-diag-has_0x_prefix")).toBeVisible();
  await page.getByTestId("bsgs-fix-has_0x_prefix-0").click();
  await expect(input).toHaveValue(p40Pub);

  // 64-char x-only input offers even/odd Y parity one-click fixes
  await input.fill(p40Pub.slice(2));
  await expect(page.getByTestId("bsgs-diag-xonly_or_private_key")).toBeVisible();
  await page.getByTestId("bsgs-fix-xonly_or_private_key-1").click();
  await expect(input).toHaveValue(p40Pub);

  // Duplicate keys show warning and deduplicate fix
  await input.fill(p40Pub + "\n" + p40Pub);
  await expect(page.getByTestId("bsgs-diag-duplicate_key")).toBeVisible();
  await page.getByTestId("bsgs-fix-duplicate_key-0").click();
  await expect(input).toHaveValue(p40Pub);

  // Uncompressed 04… public key shows diagnostic and one-click compress fix
  await input.fill(uncompressedG);
  await expect(page.getByTestId("bsgs-diag-uncompressed_pubkey")).toBeVisible();
  await page.getByTestId("bsgs-fix-uncompressed_pubkey-0").click();
  await expect(input).toHaveValue(PUBLIC_KEY);
  await expect(select).toHaveValue("1");
  await expect(cmd).toContainText("-f p1_pub.txt");
  await expect(page.getByTestId("bsgs-diag-uncompressed_pubkey")).toHaveCount(0);

  // Conflicting multi-puzzle ranges (#40 and #135) show diagnostic and one-click resolution buttons
  await input.fill(p40Pub + "\n" + p135Pub);
  await expect(page.getByTestId("bsgs-diag-conflicting_puzzle_ranges")).toBeVisible();
  await expect(page.getByTestId("bsgs-fix-conflicting_puzzle_ranges-0")).toContainText("Use only Puzzle #40");
  await expect(page.getByTestId("bsgs-fix-conflicting_puzzle_ranges-1")).toContainText("Use only Puzzle #135");
  await page.getByTestId("bsgs-fix-conflicting_puzzle_ranges-0").click();
  await expect(select).toHaveValue("40");
  await expect(input).toHaveValue(p40Pub);
  await expect(cmd).toContainText("-f p40_pub.txt");
  await expect(page.getByTestId("bsgs-diag-conflicting_puzzle_ranges")).toHaveCount(0);

  // WIF private key shows safety diagnostic and one-click replacement fix
  await input.fill(scalarOneWif);
  await expect(page.getByTestId("bsgs-diag-wif_private_key")).toBeVisible();
  await page.getByTestId("bsgs-fix-wif_private_key-0").click();
  await expect(input).toHaveValue(p40Pub);
  await expect(page.getByTestId("bsgs-diag-wif_private_key")).toHaveCount(0);

  // Bitcoin puzzle address shows diagnostic and one-click replacement fix with exposed pubkey
  await input.fill(p135Address);
  await expect(page.getByTestId("bsgs-diag-bitcoin_address")).toBeVisible();
  await page.getByTestId("bsgs-fix-bitcoin_address-0").click();
  await expect(input).toHaveValue(p135Pub);
  await expect(select).toHaveValue("135");
  await expect(cmd).toContainText("-f p135_pub.txt");
  await expect(page.getByTestId("bsgs-diag-bitcoin_address")).toHaveCount(0);

  // Invalid curve point shows diagnostic
  await input.fill("02" + "00".repeat(32));
  await expect(page.getByTestId("bsgs-diag-invalid_curve_point")).toBeVisible();

  // Reset to Puzzle #135 example
  await page.getByTestId("button-bsgs-reset").click();
  await expect(select).toHaveValue("135");
  await expect(input).toHaveValue(p135Pub);
  await expect(cmd).toContainText("-f p135_pub.txt");

  expect(apiRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("Kangaroo Step 2 dynamically validates public keys, updates in.txt and -d DP bits, and stays offline", async ({ page }) => {
  const apiRequests: string[] = [];
  const pageErrors: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) apiRequests.push(request.url());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.getByTestId("nav-hunting").click();
  await page.getByTestId("tab-hunt-kangaroo").click();

  const input = page.getByTestId("input-kangaroo-pubkeys");
  const filePreview = page.getByTestId("kangaroo-file-preview");
  const cmd = page.getByTestId("kangaroo-dynamic-command");
  const select = page.getByTestId("select-kangaroo-puzzle");

  const p40Pub = "03a2efa402fd5268400c77c20e574ba86409ededee7c4020e4b9f0edbee53de0d4";
  const p135Pub = "02145d2611c823a396ef6712ce0f712f09b9b4f3135e3e0aa3230fb9b6d08d1e16";

  // Default state: Puzzle #40 test key with -d 12 and 3-line in.txt
  await expect(input).toHaveValue(p40Pub);
  await expect(select).toHaveValue("40");
  await expect(filePreview).toHaveText(`8000000000\nffffffffff\n${p40Pub}`);
  await expect(cmd).toContainText("-d 12 -o p40_found.txt p40_in.txt");

  // Auto-sync when entering Puzzle #135's exposed pubkey updates in.txt and -d 28
  await input.fill(p135Pub);
  await expect(select).toHaveValue("135");
  await expect(filePreview).toHaveText(`4000000000000000000000000000000000\n7fffffffffffffffffffffffffffffffff\n${p135Pub}`);
  await expect(cmd).toContainText("-d 28 -o p135_found.txt p135_in.txt");

  // Selecting Hash160-only Puzzle #71 shows error diagnostic with one-click fix
  await select.selectOption("71");
  await expect(page.getByTestId("kangaroo-diag-hash160_only_puzzle")).toBeVisible();
  await page.getByTestId("kangaroo-fix-hash160_only_puzzle-0").click();
  await expect(select).toHaveValue("135");

  // 0x-prefixed key shows error and one-click strip fix
  await input.fill("0x" + p135Pub);
  await expect(page.getByTestId("kangaroo-diag-has_0x_prefix")).toBeVisible();
  await page.getByTestId("kangaroo-fix-has_0x_prefix-0").click();
  await expect(input).toHaveValue(p135Pub);

  // Invalid curve point shows diagnostic
  await input.fill("02" + "00".repeat(32));
  await expect(page.getByTestId("kangaroo-diag-invalid_curve_point")).toBeVisible();

  // Reset back to Puzzle #40 test key
  await page.getByTestId("button-kangaroo-reset").click();
  await expect(select).toHaveValue("40");
  await expect(input).toHaveValue(p40Pub);
  await expect(filePreview).toHaveText(`8000000000\nffffffffff\n${p40Pub}`);
  await expect(cmd).toContainText("-d 12 -o p40_found.txt p40_in.txt");

  expect(apiRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("header color-coded status toggles reflect key memory and network mode states", async ({ page }) => {
  await page.getByTestId("nav-monitor").click();

  const keyGroup = page.getByTestId("status-key-empty");
  const keyInMemoryBtn = page.getByTestId("button-key-in-memory");
  const keyEmptyBtn = page.getByTestId("button-wipe-key");
  const onlineBtn = page.getByTestId("button-mode-online");
  const offlineBtn = page.getByTestId("button-mode-offline");

  await expect(keyGroup).toBeVisible();
  await expect(keyInMemoryBtn).toContainText("Hidden Key In Memory");
  await expect(keyEmptyBtn).toContainText("Key Not In Memory");
  await expect(keyInMemoryBtn).toHaveAttribute("aria-pressed", "false");
  await expect(keyEmptyBtn).toHaveAttribute("aria-pressed", "true");

  // beforeEach starts in Offline mode (psw.offlineMode = "1")
  await expect(onlineBtn).toContainText("WiFi-Connected");
  await expect(offlineBtn).toContainText("WiFi-Disconnected");
  await expect(offlineBtn).toHaveAttribute("aria-pressed", "true");
  await expect(onlineBtn).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("banner-offline")).toBeVisible();

  // Switch to WiFi-Connected and back to WiFi-Disconnected
  await onlineBtn.click();
  await expect(onlineBtn).toHaveAttribute("aria-pressed", "true");
  await expect(offlineBtn).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("banner-offline")).toHaveCount(0);

  await offlineBtn.click();
  await expect(offlineBtn).toHaveAttribute("aria-pressed", "true");
  await expect(onlineBtn).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("banner-offline")).toBeVisible();

  // Verify no horizontal overflow on narrow mobile viewport
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(keyGroup).toBeVisible();
  await expect(page.getByTestId("toggle-mode")).toBeVisible();
  const overflowsMobile = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflowsMobile).toBe(false);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Clicking Hidden Key In Memory when empty navigates to /verify
  await keyInMemoryBtn.click();
  await expect(page).toHaveURL(/\/verify$/);

  // Load throwaway scalar-one key and verify toggle switches to held state
  await page.getByTestId("input-private-key").fill("0".repeat(63) + "1");
  await page.getByTestId("button-use-key").click();
  await expect(page.getByTestId("status-key-held")).toBeVisible();
  await expect(keyInMemoryBtn).toHaveAttribute("aria-pressed", "true");
  await expect(keyEmptyBtn).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("text-wipe-countdown")).toBeVisible();

  // Clicking Key Not In Memory immediately wipes the held key
  await keyEmptyBtn.click();
  await expect(page.getByTestId("status-key-empty")).toBeVisible();
  await expect(keyEmptyBtn).toHaveAttribute("aria-pressed", "true");
  await expect(keyInMemoryBtn).toHaveAttribute("aria-pressed", "false");
});

test("top multi-coin donation QR switches color-coded addresses and packs all 6 RGB LSB planes", async ({ page }) => {
  const banner = page.getByTestId("section-top-donation");
  await expect(banner).toBeVisible();
  const canvas = page.getByTestId("canvas-top-donation-qr");
  await expect(canvas).toBeVisible();

  // Dialing an unmatched combo (R + Bit 2) scrambles the QR into interference mode
  await page.getByTestId("select-qr-bit-depth").selectOption("2");
  await expect(page.getByTestId("text-top-donation-scrambled")).toBeVisible();
  await expect(page.getByTestId("text-top-donation-bitplane")).toContainText("Scrambled");
  await expect(banner).toHaveAttribute("data-unlocked-coin", "locked");

  // Dialing R+G+Y + Bit 2 aligns the plane, but still stays locked until the RMD-160 address test matches!
  await page.getByTestId("button-qr-channel-g").click();
  await page.getByTestId("button-qr-channel-y").click();
  await expect(page.getByTestId("text-top-donation-scrambled")).toBeVisible();
  await expect(page.getByTestId("text-top-donation-scrambled")).toContainText("RMD-160");
  await expect(banner).toHaveAttribute("data-unlocked-coin", "locked");

  // Selecting the matching BTC Nested RMD-160 from the dropdown unlocks BTC Nested SegWit and transitions the banner
  const nestedOptionValue = await page.getByTestId("select-qr-rmd160").evaluate((el: HTMLSelectElement) => {
    const scrambled = document.querySelector('[data-testid="text-top-donation-scrambled"]')?.textContent ?? "";
    const match = scrambled.match(/target prefix\s+([0-9a-f]{10})/i);
    if (!match) return "";
    const opt = Array.from(el.options).find((o) => o.value.startsWith(match[1]!));
    return opt?.value ?? "";
  });
  expect(nestedOptionValue).toMatch(/^[0-9a-f]{40}$/);
  await page.getByTestId("select-qr-rmd160").selectOption(nestedOptionValue);
  await expect(page.getByTestId("text-top-donation-address")).toHaveText("3A3VQbccs9gEhfGhMDyDYGGF65Y8C44BYU");
  await expect(page.getByTestId("text-top-donation-bitplane")).toContainText("R-LSB1");
  await expect(banner).toHaveAttribute("data-unlocked-coin", "btc-nested");
  await expect(page.getByTestId("popup-top-donation-congrats")).toContainText("$ You Did It!");
  await expect(page.getByTestId("text-top-donation-countdown")).toContainText("s");
  await expect(page.getByTestId("popup-top-donation-scan")).toContainText(
    "SCAN ME NOW TO DONATE TO THE BTCBuild2Sweep.com Project!",
  );

  const expected = [
    ["btc-segwit", "bc1q6grwndt9c66en3a0u32ftfzkrp20s3lkhtkvw7", "R-LSB0"],
    ["btc-nested", "3A3VQbccs9gEhfGhMDyDYGGF65Y8C44BYU", "R-LSB1"],
    ["xec", "ecash:qrfqd6d4vhrttxw84lj9f9dy2cv9f7z87cl2hwcpg2", "G-LSB0"],
    ["bch", "bitcoincash:qrfqd6d4vhrttxw84lj9f9dy2cv9f7z87cx8r9rmwa", "G-LSB1"],
    ["btg", "GczSbjHhRErGADuKrBgEkhtbtCqp3q2q4e", "B-LSB0"],
    ["ltc", "LeNUSpGaX3V2LZJC6P1RbxcUBFRF7BBhru", "B-LSB1"],
  ] as const;

  for (const [id, address, plane] of expected) {
    const btn = page.getByTestId(`button-donation-coin-${id}`);
    await btn.click();
    await expect(btn).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("text-top-donation-address")).toHaveText(address);
    await expect(page.getByTestId("text-top-donation-bitplane")).toContainText(plane);
  }
  await expect(page.getByTestId("text-top-donation-progress")).toHaveText("6/6 unlocked");

  // Verify all 6 RGB LSB bit-planes (R0, R1, G0, G1, B0, B1) contain real distinct QR bit data
  const planeStats = await canvas.evaluate((el: HTMLCanvasElement) => {
    const ctx = el.getContext("2d")!;
    const { data, width, height } = ctx.getImageData(0, 0, el.width, el.height);
    const total = width * height;
    const counts = [0, 0, 0, 0, 0, 0]; // R0, R1, G0, G1, B0, B1
    for (let i = 0; i < data.length; i += 4) {
      if (data[i]! & 1) counts[0]++;
      if (data[i]! & 2) counts[1]++;
      if (data[i + 1]! & 1) counts[2]++;
      if (data[i + 1]! & 2) counts[3]++;
      if (data[i + 2]! & 1) counts[4]++;
      if (data[i + 2]! & 2) counts[5]++;
    }
    return { total, counts };
  });

  for (const count of planeStats.counts) {
    expect(count).toBeGreaterThan(planeStats.total * 0.15);
    expect(count).toBeLessThan(planeStats.total * 0.85);
  }
});

test("sidebar sticky note sits below Legal, persists locally, switches colors, and clears", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const sticky = page.getByTestId("section-sticky-note");
  const legalNav = page.getByTestId("nav-legal");
  const main = page.locator("main");

  await expect(sticky).toBeVisible();
  const [stickyBox, legalBox, mainBox] = await Promise.all([
    sticky.boundingBox(),
    legalNav.boundingBox(),
    main.boundingBox(),
  ]);
  expect(stickyBox).not.toBeNull();
  expect(legalBox).not.toBeNull();
  expect(mainBox).not.toBeNull();
  expect(stickyBox!.y).toBeGreaterThanOrEqual(legalBox!.y + legalBox!.height);
  expect(stickyBox!.x + stickyBox!.width).toBeLessThanOrEqual(mainBox!.x + 4);

  const textarea = page.getByTestId("textarea-sticky-note");
  await textarea.fill("Check puzzle #66 range 20000000000000000");
  await page.getByTestId("button-sticky-note-color-mint").click();
  await expect(sticky).toHaveAttribute("data-note-color", "mint");
  await expect(page.getByTestId("text-sticky-note-status")).toContainText("saved");

  await page.reload();
  await expect(page.getByTestId("textarea-sticky-note")).toHaveValue("Check puzzle #66 range 20000000000000000");
  await expect(page.getByTestId("section-sticky-note")).toHaveAttribute("data-note-color", "mint");

  await page.getByTestId("button-sticky-note-clear").click();
  await expect(page.getByTestId("textarea-sticky-note")).toHaveValue("");
});

test("sticky note supports secure local snapshots, plain export, encrypted round-trip, and key-like protection", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const textarea = page.getByTestId("textarea-sticky-note");
  const sampleNote = "Puzzle #66 watch address: 13zb1hQbWVsc2S7ZTZnP2G4undNNpdh5so";
  await textarea.fill(sampleNote);

  // 1. Open Save / Export dialog and save a local snapshot
  await page.getByTestId("button-sticky-note-save-export").click();
  await expect(page.getByTestId("dialog-sticky-note-export")).toBeVisible();

  await page.getByTestId("tab-sticky-note-saved").click();
  await page.getByTestId("input-sticky-snapshot-title").fill("Puzzle 66 watch");
  await page.getByTestId("button-sticky-save-snapshot").click();
  await expect(page.getByTestId("list-sticky-snapshots")).toContainText("Puzzle 66 watch");

  // 2. Plain .txt local download
  await page.getByTestId("tab-sticky-note-export").click();
  const [txtDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("button-sticky-export-txt").click(),
  ]);
  expect(txtDownload.suggestedFilename()).toMatch(/^sticky-note-.*\.txt$/);

  // 3. Encrypted .psw-note.json export via local Web Worker, then decrypt-import round trip
  await page.getByTestId("input-sticky-encrypt-passphrase").fill("correct-horse-battery-99");
  await page.getByTestId("input-sticky-encrypt-confirm").fill("correct-horse-battery-99");
  const [encDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("button-sticky-export-encrypted").click(),
  ]);
  expect(encDownload.suggestedFilename()).toMatch(/^sticky-note-.*\.psw-note\.json$/);
  const encPath = await encDownload.path();
  expect(encPath).not.toBeNull();

  // Clear the sticky note, then import and decrypt the encrypted file back
  await page.keyboard.press("Escape");
  await page.getByTestId("button-sticky-note-clear").click();
  await expect(textarea).toHaveValue("");

  await page.getByTestId("button-sticky-note-save-export").click();
  await page.getByTestId("tab-sticky-note-import").click();
  await page.getByTestId("input-sticky-import-file").setInputFiles(encPath!);
  await page.getByTestId("input-sticky-decrypt-passphrase").fill("correct-horse-battery-99");
  await page.getByTestId("button-sticky-decrypt-import").click();
  await expect(page.getByTestId("text-sticky-export-feedback")).toContainText("Decrypted locally");
  await page.keyboard.press("Escape");
  await expect(textarea).toHaveValue(sampleNote);

  // 4. Key-like text protection: pauses localStorage and guards plain-text export
  const fakeHexKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  await textarea.fill(`test scalar ${fakeHexKey}`);
  await expect(page.getByTestId("section-sticky-note")).toHaveAttribute("data-memory-only", "true");
  const storedRaw = await page.evaluate(() => window.localStorage.getItem("psw_sticky_note_v1"));
  expect(storedRaw).toBeNull();

  await page.getByTestId("button-sticky-note-save-export").click();
  await expect(page.getByTestId("alert-sticky-note-sensitive")).toBeVisible();
  await expect(page.getByTestId("button-sticky-export-txt")).toBeDisabled();
  await page.getByTestId("tab-sticky-note-saved").click();
  await expect(page.getByTestId("button-sticky-save-snapshot")).toBeDisabled();
});


