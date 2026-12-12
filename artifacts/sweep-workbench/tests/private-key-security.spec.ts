import { expect, test } from "@playwright/test";
import { serializeRequestLog } from "../../api-server/src/lib/request-log.ts";

const PRIVATE_KEY = "0000000000000000000000000000000000000000000000000000000000000001";
const INVALID_WIF = "KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWo";
const BIP38_KEY = "6PRVWUbkzzsbcVac2qwfssoUJAN1Xhrg6bNk8J7Nzm5H7kxEbn2Nh2ZoGg";
const INVALID_BIP38_KEY = BIP38_KEY.slice(0, -1) + "h";
const BIP38_PASSPHRASE = "TestingOneTwoThree";
const WRONG_BIP38_PASSPHRASE = "NotTheCorrectTestPassphrase";
const SENSITIVE_INPUTS = [
  PRIVATE_KEY,
  INVALID_WIF,
  BIP38_KEY,
  INVALID_BIP38_KEY,
  BIP38_PASSPHRASE,
  WRONG_BIP38_PASSPHRASE,
];
const WITNESS_SCRIPT = "0014751e76e8199196d454941c45d1b3a323f1433bd6";
const DESTINATION = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";

test("key entry stays out of URLs, storage, logs, and requests while signing locally", async ({ page }) => {
  const requests: Promise<{ url: string; body: string | null; headers: Record<string, string> }>[] = [];
  const consoleMessages: string[] = [];

  // Request targets must never be included in API access logs, even if a caller
  // accidentally places secret text in a path or query.
  expect(
    serializeRequestLog({
      id: "security-test",
      method: "GET",
      url: `/api/${PRIVATE_KEY}?privateKey=${PRIVATE_KEY}`,
    }),
  ).toEqual({ id: "security-test", method: "GET" });

  await page.addInitScript(() => {
    const writes: string[] = [];
    Object.defineProperty(window, "__securityStorageWrites", { value: writes });
    const record = (kind: string, key: unknown, value: unknown) => {
      writes.push(JSON.stringify({ kind, key, value }));
    };

    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      record(this === window.localStorage ? "localStorage" : "sessionStorage", key, value);
      return originalSetItem.call(this, key, value);
    };

    for (const method of ["pushState", "replaceState"] as const) {
      const original = history[method];
      history[method] = function (state: unknown, unused: string, url?: string | URL | null) {
        record("history", method, { state, url });
        return original.call(this, state, unused, url);
      };
    }

    const cookieDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
    if (cookieDescriptor?.set && cookieDescriptor.get) {
      Object.defineProperty(Document.prototype, "cookie", {
        ...cookieDescriptor,
        set(value: string) {
          record("cookie", "cookie", value);
          return cookieDescriptor.set!.call(this, value);
        },
      });
    }

    if (window.IDBObjectStore) {
      for (const method of ["add", "put"] as const) {
        const original = IDBObjectStore.prototype[method];
        IDBObjectStore.prototype[method] = function (this: IDBObjectStore, value: unknown, ...args: unknown[]) {
          record("indexedDB", method, value);
          return original.call(this, value, ...args);
        } as typeof original;
      }
    }
  });

  page.on("request", (request) => {
    requests.push(
      (async () => ({
        url: request.url(),
        body: request.postData(),
        headers: await request.allHeaders(),
      }))(),
    );
  });
  page.on("console", (message) => consoleMessages.push(message.text()));
  page.on("pageerror", (error) => consoleMessages.push(error.message));

  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const body =
      pathname === "/api/chain/fees"
        ? { consensus: { fastest: 2, halfHour: 2, hour: 2, economy: 2 }, sources: [] }
        : pathname === "/api/chain/sources"
          ? { consensusHeight: 900_000, heightsAgree: true, sources: [] }
          : pathname.startsWith("/api/chain/address/")
            ? {
                sources: [],
                utxos: [],
                agreement: "insufficient",
                discrepancies: [],
                totalSats: "0",
                pubkeyExposed: false,
                exposedPubkey: null,
                mempoolSpendDetected: false,
                checkedAt: new Date().toISOString(),
              }
            : { status: "ok" };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });

  const assertNoLeaks = async () => {
    await expect
      .poll(async () => {
        const browserState = await page.evaluate(() => ({
          url: location.href,
          localStorage: Object.entries(localStorage),
          sessionStorage: Object.entries(sessionStorage),
          cookies: document.cookie,
          storageWrites: (window as Window & { __securityStorageWrites?: string[] }).__securityStorageWrites ?? [],
        }));
        const observedRequests = await Promise.all(requests);
        const snapshot = JSON.stringify({ browserState, observedRequests, consoleMessages });
        return SENSITIVE_INPUTS.filter((input) => snapshot.includes(input));
      })
      .toEqual([]);
  };

  await page.goto("/verify");
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-accept-terms").click();

  const privateKeyInput = page.getByTestId("input-private-key");
  await privateKeyInput.fill(INVALID_WIF);
  const wifError = page.getByText(/WIF \(Wallet Import Format\): Base58Check checksum mismatch/);
  await expect(wifError).toBeVisible({ timeout: 15_000 });
  await expect(wifError).not.toContainText(INVALID_WIF);
  await assertNoLeaks();

  await privateKeyInput.fill(INVALID_BIP38_KEY);
  await page.getByTestId("input-bip38-passphrase").fill(WRONG_BIP38_PASSPHRASE);
  await page.getByTestId("button-verify-key").click();
  const bip38ChecksumError = page.getByText(/BIP38 encrypted key: Base58Check checksum mismatch/);
  await expect(bip38ChecksumError).toBeVisible({ timeout: 15_000 });
  await expect(bip38ChecksumError).not.toContainText(INVALID_BIP38_KEY);
  await assertNoLeaks();

  await privateKeyInput.fill(PRIVATE_KEY);
  await page.getByTestId("button-use-key").waitFor({ state: "visible", timeout: 15_000 });
  await page.getByTestId("button-use-key").click();
  await expect(page).toHaveURL(/\/build$/);
  await expect(page.getByTestId("status-key-held")).toBeVisible();
  await assertNoLeaks();

  await page.getByTestId("button-mode-offline").click();
  await page.getByTestId("input-utxo-txid-0").fill("a".repeat(64));
  await page.getByTestId("input-utxo-amount-0").fill("100000");
  await page.getByTestId("input-utxo-spk-0").fill(WITNESS_SCRIPT);
  await page.getByTestId("input-destination").fill(DESTINATION);
  await page.getByTestId("input-fee-rate").fill("2");
  await expect(page.getByTestId("button-sign")).toBeEnabled();
  const requestsBeforeSigning = requests.length;
  await page.getByTestId("button-sign").click();
  await expect(page.getByTestId("status-build")).toContainText("Signed and verified", { timeout: 15_000 });
  expect(requests).toHaveLength(requestsBeforeSigning);
  await assertNoLeaks();

  await page.getByTestId("button-wipe-key").click();
  await page.getByTestId("input-private-key").fill(BIP38_KEY);
  const bip38Passphrase = page.getByTestId("input-bip38-passphrase");
  await bip38Passphrase.fill(WRONG_BIP38_PASSPHRASE);
  await page.getByTestId("button-verify-key").click();
  const wrongPassphraseError = page.getByText(/Wrong passphrase/i);
  await expect(wrongPassphraseError).toBeVisible({ timeout: 30_000 });
  await expect(wrongPassphraseError).not.toContainText(BIP38_KEY);
  await expect(wrongPassphraseError).not.toContainText(WRONG_BIP38_PASSPHRASE);
  await assertNoLeaks();

  await bip38Passphrase.fill(BIP38_PASSPHRASE);
  await page.getByTestId("button-verify-key").click();
  await page.getByTestId("button-load-key").waitFor({ state: "visible", timeout: 15_000 });
  await assertNoLeaks();

  const finalEvidence = JSON.stringify({
    browser: await page.evaluate(() => ({
      url: location.href,
      localStorage: Object.entries(localStorage),
      sessionStorage: Object.entries(sessionStorage),
      cookies: document.cookie,
      storageWrites: (window as Window & { __securityStorageWrites?: string[] }).__securityStorageWrites ?? [],
    })),
    requests: await Promise.all(requests),
    consoleMessages,
  });
  for (const input of SENSITIVE_INPUTS) expect(finalEvidence).not.toContain(input);
});

test("inactivity wipe clears the held key and signed build after switching pages", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem("psw.autoWipeMinutes", "1"));
  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const body =
      pathname === "/api/chain/fees"
        ? { consensus: { fastest: 2, halfHour: 2, hour: 2, economy: 2 }, sources: [] }
        : pathname === "/api/chain/sources"
          ? { consensusHeight: 900_000, heightsAgree: true, sources: [] }
          : pathname.startsWith("/api/chain/address/")
            ? {
                sources: [],
                utxos: [],
                agreement: "insufficient",
                discrepancies: [],
                totalSats: "0",
                pubkeyExposed: false,
                exposedPubkey: null,
                mempoolSpendDetected: false,
                checkedAt: new Date().toISOString(),
              }
            : { status: "ok" };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });

  await page.goto("/verify");
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-accept-terms").click();
  await page.getByTestId("input-private-key").fill(PRIVATE_KEY);
  await page.getByTestId("button-use-key").waitFor({ state: "visible", timeout: 15_000 });
  await page.getByTestId("button-use-key").click();
  await expect(page.getByTestId("status-key-held")).toBeVisible();

  await page.getByTestId("button-mode-offline").click();
  await page.getByTestId("input-utxo-txid-0").fill("a".repeat(64));
  await page.getByTestId("input-utxo-amount-0").fill("100000");
  await page.getByTestId("input-utxo-spk-0").fill(WITNESS_SCRIPT);
  await page.getByTestId("input-destination").fill(DESTINATION);
  await page.getByTestId("input-fee-rate").fill("2");
  await expect(page.getByTestId("button-sign")).toBeEnabled();
  await page.getByTestId("button-sign").click();
  await expect(page.getByTestId("status-build")).toContainText("Signed and verified", { timeout: 15_000 });
  await expect(page.getByTestId("panel-raw-annotated")).toBeVisible();

  await page.getByRole("link", { name: "Verify key" }).click();
  await expect(page).toHaveURL(/\/verify$/);
  await expect(page.getByTestId("status-key-held")).toBeVisible();

  await page.clock.fastForward(61_000);
  await expect(page.getByTestId("status-key-empty")).toBeVisible();
  await expect(page.getByTestId("status-key-held")).toHaveCount(0);

  await page.getByRole("link", { name: "Build sweep" }).click();
  await expect(page).toHaveURL(/\/build$/);
  await expect(page.getByTestId("status-key-empty")).toBeVisible();
  await expect(page.getByText("Load a key first")).toBeVisible();
  await expect(page.getByTestId("status-build")).toHaveCount(0);
  await expect(page.getByTestId("panel-raw-annotated")).toHaveCount(0);
  await expect(page.getByTestId("button-sign")).toBeDisabled();
  await expect(page.getByText("Nothing to send yet")).toBeVisible();
});

test("inactivity wipe clears the key promptly when returning from a background tab", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    localStorage.setItem("psw.autoWipeMinutes", "1");
    const originalSetInterval = window.setInterval.bind(window);
    window.setInterval = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
      const id = originalSetInterval(handler, timeout, ...args);
      if (timeout === 1000) {
        (window as Window & { __keyWipeInterval?: number }).__keyWipeInterval = id;
      }
      return id;
    }) as typeof window.setInterval;
  });
  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const body =
      pathname === "/api/chain/fees"
        ? { consensus: { fastest: 2, halfHour: 2, hour: 2, economy: 2 }, sources: [] }
        : pathname === "/api/chain/sources"
          ? { consensusHeight: 900_000, heightsAgree: true, sources: [] }
          : pathname.startsWith("/api/chain/address/")
            ? {
                sources: [],
                utxos: [],
                agreement: "insufficient",
                discrepancies: [],
                totalSats: "0",
                pubkeyExposed: false,
                exposedPubkey: null,
                mempoolSpendDetected: false,
                checkedAt: new Date().toISOString(),
              }
            : { status: "ok" };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });

  await page.goto("/verify");
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-accept-terms").click();
  await page.getByTestId("input-private-key").fill(PRIVATE_KEY);
  await page.getByTestId("button-use-key").waitFor({ state: "visible", timeout: 15_000 });
  await page.getByTestId("button-use-key").click();
  await expect(page.getByTestId("status-key-held")).toBeVisible();

  await page.getByTestId("button-mode-offline").click();
  await page.getByTestId("input-utxo-txid-0").fill("a".repeat(64));
  await page.getByTestId("input-utxo-amount-0").fill("100000");
  await page.getByTestId("input-utxo-spk-0").fill(WITNESS_SCRIPT);
  await page.getByTestId("input-destination").fill(DESTINATION);
  await page.getByTestId("input-fee-rate").fill("2");
  await expect(page.getByTestId("button-sign")).toBeEnabled();
  await page.getByTestId("button-sign").click();
  await expect(page.getByTestId("status-build")).toContainText("Signed and verified", { timeout: 15_000 });
  await expect(page.getByTestId("panel-raw-annotated")).toBeVisible();

  await page.evaluate(() => {
    const interval = (window as Window & { __keyWipeInterval?: number }).__keyWipeInterval;
    if (interval !== undefined) window.clearInterval(interval);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(61_000);
  await expect(page.getByTestId("status-key-held")).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });

  await expect(page.getByTestId("status-key-empty")).toBeVisible();
  await expect(page.getByTestId("status-key-held")).toHaveCount(0);
  await expect(page.getByText("Load a key first")).toBeVisible();
  await expect(page.getByTestId("status-build")).toHaveCount(0);
  await expect(page.getByTestId("panel-raw-annotated")).toHaveCount(0);
  await expect(page.getByTestId("button-sign")).toBeDisabled();
  await expect(page.getByText("Nothing to send yet")).toBeVisible();
});
