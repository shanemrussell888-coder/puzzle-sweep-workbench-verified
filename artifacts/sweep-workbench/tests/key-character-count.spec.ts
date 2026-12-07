import { expect, test } from "@playwright/test";

test("secure verify input counts typing, pasting, deleting and clearing while masked", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("psw.offlineMode", "1"));
  await page.goto("/verify");
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-accept-terms").click();
  const input = page.getByTestId("input-private-key");
  const counter = page.getByTestId("text-key-character-count");
  await expect(counter).toHaveText("0 characters");
  await input.pressSequentially("1");
  await expect(counter).toHaveText("1 character");
  await input.pressSequentially("234");
  await expect(counter).toHaveText("4 characters");
  await expect(input).toHaveClass(/masked/);
  await input.press("Backspace");
  await expect(counter).toHaveText("3 characters");
  // Fill exercises the same input event used by paste, including surrounding whitespace.
  await input.fill(" " + "0".repeat(63) + "1 ");
  await expect(counter).toHaveText("66 characters");
  await page.getByTestId("button-toggle-key-visibility").click();
  await expect(counter).toHaveText("66 characters");
  await input.fill("");
  await expect(counter).toHaveText("0 characters");
});

test("signing, transaction, address and converter key inputs all show live character counts", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("psw.offlineMode", "1"));
  await page.goto("/");
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-accept-terms").click();

  await page.getByTestId("nav-build").click();
  await page.getByTestId("input-private-key").fill("abc");
  await expect(page.getByTestId("text-key-character-count")).toHaveText("3 characters");

  await page.getByTestId("nav-decode").click();
  await page.getByTestId("input-raw-hex").fill("00 ff");
  await expect(page.getByTestId("text-raw-hex-character-count")).toHaveText("5 characters");
  await expect(page.getByText("2 bytes")).toBeVisible();

  await page.getByTestId("nav-convert").click();
  await page.getByTestId("input-convert").fill("public-key");
  await expect(page.getByTestId("text-convert-character-count")).toHaveText("10 characters");

  await page.getByTestId("nav-keys").click();
  await page.getByTestId("input-private-key").fill("a".repeat(64));
  await expect(page.getByTestId("text-key-character-count")).toHaveText("64 characters");
});
