import { expect, test } from "@playwright/test";

test("all navigation and offline feature sections remain discoverable on narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("psw.offlineMode", "1"));
  const apiRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) apiRequests.push(request.url());
  });
  // Going online is explicit; do not hit external providers or mutate the shared monitor.
  await page.route("**/api/**", (route) => route.fulfill({
    status: 503, contentType: "application/json", body: JSON.stringify({ error: "Test API unavailable" }),
  }));

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-accept-terms").click();

  const navigation = page.getByRole("navigation", { name: "Workbench pages" });
  await expect(navigation.getByRole("link")).toHaveCount(12);
  for (const link of await navigation.getByRole("link").all()) {
    await expect(link).toBeVisible();
    const box = await link.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  }
  for (const name of ["summary", "sources", "alerts", "fees", "easiest"]) {
    await expect(page.getByTestId(`panel-${name}`)).toBeVisible();
  }
  expect(apiRequests).toEqual([]);

  await navigation.getByRole("link", { name: "Monitor", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Activity monitor" })).toBeVisible();
  for (const name of ["Alerts", "Automatic scanning", "Scan runs"]) {
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByTestId("button-scan-now")).toBeDisabled();
  await expect(page.getByTestId("switch-open-only")).toBeDisabled();
  expect(apiRequests).toEqual([]);

  await page.getByTestId("button-return-online").click();
  await expect(page.getByTestId("banner-offline")).toHaveCount(0);
  // Reconnecting does not grant ownership; failed permission checks fail closed.
  await expect(page.getByTestId("button-scan-now")).toBeDisabled();
  await expect(page.getByTestId("switch-open-only")).toBeEnabled();
  await expect.poll(() => apiRequests.length).toBeGreaterThan(0);
});
