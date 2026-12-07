import { expect, test } from "@playwright/test";
import { serializeRequestLog } from "../../api-server/src/lib/request-log.ts";

const PRIVATE_KEY = "0000000000000000000000000000000000000000000000000000000000000001";
const BIP38_KEY = "6PRVWUbkzzsbcVac2qwfssoUJAN1Xhrg6bNk8J7Nzm5H7kxEbn2Nh2ZoGg";
const BIP38_PASSPHRASE = "TestingOneTwoThree";
const SENSITIVE_INPUTS = [PRIVATE_KEY, BIP38_KEY, BIP38_PASSPHRASE];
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

  await page.getByTestId("input-private-key").fill(PRIVATE_KEY);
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
  await page.getByTestId("input-bip38-passphrase").fill(BIP38_PASSPHRASE);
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
