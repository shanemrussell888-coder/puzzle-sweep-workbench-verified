import { expect, test } from "@playwright/test";

test("updates the mounted puzzle heading in both directions through client-side links", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("psw.offlineMode", "1");
  });
  await page.goto("/puzzles/1");

  const termsDialog = page.getByTestId("dialog-terms");
  if (await termsDialog.isVisible()) {
    await page.getByTestId("checkbox-accept-terms").click();
    await page.getByTestId("button-accept-terms").click();
  }

  const heading = page.locator("main h1");
  await expect(heading).toHaveText("Puzzle #1");
  const mountedHeading = await heading.elementHandle();
  expect(mountedHeading).not.toBeNull();

  // Vite serves this test-only fixture; no navigation controls ship in the app.
  await page.addScriptTag({
    type: "module",
    content: 'import "/tests/fixtures/puzzle-navigation.tsx";',
  });
  const links = page.getByRole("navigation", { name: "Puzzle transition test" });
  const documentRequests: string[] = [];
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      documentRequests.push(request.url());
    }
  });

  for (const number of [160, 1]) {
    await links.getByRole("link", { name: `Open puzzle ${number}`, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/puzzles/${number}$`));
    await expect(heading).toHaveText(`Puzzle #${number}`);
    // A remount (even within the SPA) could mask stale parameter handling.
    expect(await mountedHeading!.evaluate((element) => element === document.querySelector("main h1"))).toBe(true);
    expect(documentRequests).toEqual([]);
  }
});
