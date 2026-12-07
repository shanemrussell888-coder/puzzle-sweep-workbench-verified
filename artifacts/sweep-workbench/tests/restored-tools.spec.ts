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
  await page.getByTestId("nav-keys").click();
  await expect(page.getByRole("heading", { name: "Key Converter Tool" })).toBeVisible();
  await page.getByTestId("tab-public").click();
  await page.getByTestId("input-pubkey").fill(PUBLIC_KEY);
  await expect(page.getByText(PUBLIC_KEY, { exact: true }).first()).toBeVisible();
  await page.getByTestId("nav-practice").click();
  await expect(page.getByRole("heading", { name: "Learn to sweep, safely" })).toBeVisible();
  await page.getByTestId("button-start-practice").click();
  await expect(page.getByTestId("panel-practice-builder")).toBeVisible();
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
