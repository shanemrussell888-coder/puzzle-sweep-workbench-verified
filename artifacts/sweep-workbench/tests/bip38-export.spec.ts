import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("psw.offlineMode", "1"));
  await page.goto("/keys", { waitUntil: "domcontentloaded" });
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-accept-terms").click();
  await page.addScriptTag({ type: "module", url: "/tests/fixtures/bip38-card.tsx" });
  await expect(page.locator("#bip38-test-root").getByTestId("input-bip38-encrypt")).toBeVisible();
});

for (const change of ["key", "passphrase", "compression"] as const) {
  test(`discards a completed export after changing its ${change}`, async ({ page }) => {
    const card = page.locator("#bip38-test-root");
    const pass = card.getByTestId("input-bip38-encrypt");
    await pass.fill("original test passphrase");
    await card.getByTestId("button-bip38-encrypt").click();
    if (change === "key") {
      await page.evaluate(() => (window as any).bip38Harness.setKey("2".padStart(64, "0")));
      await expect(pass).toHaveValue("");
    } else if (change === "passphrase") {
      await pass.fill("changed test passphrase");
      // Even changing back cannot revive a superseded operation.
      await pass.fill("original test passphrase");
    } else {
      await card.getByTestId("check-bip38-compressed").uncheck();
    }
    await page.evaluate(async () => {
      (window as any).bip38Harness.resolve(0);
      // Allow React to commit a promise completion before asserting absence.
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
    await expect(card.getByTestId("out-bip38-value")).toHaveCount(0);
    await expect(card.getByTestId("out-bip38-copy")).toHaveCount(0);
  });
}

test("an obsolete completion cannot overwrite or unlock a newer encryption", async ({ page }) => {
  const card = page.locator("#bip38-test-root");
  await card.getByTestId("input-bip38-encrypt").fill("first test passphrase");
  await card.getByTestId("button-bip38-encrypt").click();
  await card.getByTestId("input-bip38-encrypt").fill("second test passphrase");
  await card.getByTestId("button-bip38-encrypt").click();
  await page.evaluate(() => (window as any).bip38Harness.reject(0));
  await expect(card.getByTestId("button-bip38-encrypt")).toBeDisabled();
  await expect(card.getByText("Obsolete encryption error")).toHaveCount(0);
  await page.evaluate(() => (window as any).bip38Harness.resolve(1));
  await expect(card.getByTestId("out-bip38-copy")).toBeVisible();
  await expect(card.getByTestId("button-bip38-encrypt")).toBeEnabled();
});
