import { expect, test, type Page } from "@playwright/test";

async function openVerify(page: Page) {
  await page.route("**/api/**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ status: "ok" }),
  }));
  await page.goto("/verify");
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-accept-terms").click();
  await expect(page.getByTestId("input-private-key")).toBeVisible();
}

test("explicit preparation makes unvisited tools and local signing work after physical disconnect", async ({ page, context }) => {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => requests.push(request.url() + (request.postData() ?? "")));
  page.on("pageerror", (error) => errors.push(error.message));
  await openVerify(page);
  const buildDownloads = () => requests.filter((url) => /\/assets\/build-[^/]+\.js/.test(url));
  expect(buildDownloads()).toHaveLength(0);
  await expect(page.getByTestId("status-offline-tools")).toContainText("Not ready");

  await page.getByTestId("button-prepare-offline").click();
  await expect(page.getByTestId("status-offline-tools")).toContainText("Tools loaded");
  expect(buildDownloads().length).toBeGreaterThan(0);
  // Importing pages must not mount them or change the user's current route.
  await expect(page).toHaveURL(/\/verify$/);
  await page.getByTestId("button-mode-offline").click();
  await context.setOffline(true);
  await expect(page.getByRole("region", { name: "Offline tool preparation" })).toContainText("browser reports offline");
  const beforeDisconnectNavigation = requests.length;

  // Published, valueless scalar-one vector only; never use a real private key.
  const throwawayKey = "0".repeat(63) + "1";
  await page.getByTestId("input-private-key").fill(throwawayKey);
  await page.getByTestId("button-use-key").click();
  await expect(page).toHaveURL(/\/build$/);
  await page.getByTestId("input-utxo-txid-0").fill("a".repeat(64));
  await page.getByTestId("input-utxo-amount-0").fill("100000");
  await page.getByTestId("input-utxo-spk-0").fill("0014751e76e8199196d454941c45d1b3a323f1433bd6");
  await page.getByTestId("input-destination").fill("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq");
  await page.getByTestId("input-fee-rate").fill("2");
  await expect(page.getByTestId("button-sign")).toBeEnabled();
  await page.getByTestId("button-sign").click();
  await expect(page.getByTestId("status-build")).toContainText("Signed and verified");
  await page.getByTestId("button-wipe-key").click();

  for (const route of ["decode", "puzzles", "monitor", "convert", "keys", "encrypt", "practice", "security", "legal", "home", "verify"]) {
    await page.getByTestId("nav-" + route).click();
    await expect(page.getByRole("heading", { name: "This page couldn’t load" })).toHaveCount(0);
    await expect(page.getByText("Loading page…", { exact: true })).toHaveCount(0);
  }
  expect(requests.slice(beforeDisconnectNavigation)).toEqual([]);
  expect(errors).toEqual([]);
  expect(requests.join("\n")).not.toContain(throwawayKey);
  const stored = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
  expect(stored).not.toContain(throwawayKey);

  await context.setOffline(false);
  await page.reload();
  await expect(page.getByTestId("status-offline-tools")).toContainText("Not ready");
  await expect(page.getByTestId("button-prepare-offline")).toBeDisabled();
});

test("offline preference and physical disconnect never imply unvisited tools are ready", async ({ page, context }) => {
  await openVerify(page);
  await page.getByTestId("button-mode-offline").click();
  await expect(page.getByTestId("status-offline-tools")).toContainText("Not ready");
  await expect(page.getByTestId("button-prepare-offline")).toBeDisabled();
  await context.setOffline(true);
  await page.getByTestId("nav-build").click();
  await expect(page.getByRole("heading", { name: "This page couldn’t load" })).toBeVisible();
  await expect(page.getByTestId("status-offline-tools")).toContainText("Not ready");
  await expect(page.getByTestId("status-offline-tools")).not.toContainText("Tools loaded");
});

test("failed shared preparation stays not ready until a clean reload after reconnecting", async ({ page }) => {
  await openVerify(page);
  await page.route("**/assets/build-*.js", (route) => route.abort());
  await page.getByTestId("button-prepare-offline").click();
  await expect(page.getByTestId("status-offline-tools")).toContainText("Not ready: some tools");
  await expect(page.getByTestId("status-offline-tools")).not.toContainText("Tools loaded");
  await page.unroute("**/assets/build-*.js");
  await page.getByTestId("button-prepare-offline").click();
  await expect(page.getByTestId("status-offline-tools")).toContainText("Not ready for disconnected navigation");
  await page.getByTestId("button-prepare-offline").click();
  // Practice statically imports Build. Native module maps may retain the failed
  // shared import even when the top-level retry modules have fresh identities.
  await expect(page.getByTestId("status-offline-tools")).toContainText("If it still fails, reload this tab");
  await expect(page.getByTestId("status-offline-tools")).not.toContainText("Tools loaded");
  await page.reload();
  await expect(page.getByTestId("status-offline-tools")).toContainText("Not ready for disconnected navigation");
  await page.getByTestId("button-prepare-offline").click();
  await expect(page.getByTestId("status-offline-tools")).toContainText("Tools loaded");
});
