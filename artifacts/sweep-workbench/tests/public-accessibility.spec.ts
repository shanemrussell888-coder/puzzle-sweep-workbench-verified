import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("psw.offlineMode", "1"));
  await page.goto("/");
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-accept-terms").click();
});

async function checkTabs(page: Page) {
  const tabs = page.getByRole("tab");
  const count = await tabs.count();
  for (let i = 0; i < count; i++) {
    const tab = tabs.nth(i);
    const id = await tab.getAttribute("id");
    const panelId = await tab.getAttribute("aria-controls");
    expect(id).toBeTruthy();
    expect(panelId).toBeTruthy();
    const panel = page.locator(`[id="${panelId}"]`);
    await expect(panel).toHaveAttribute("role", "tabpanel");
    await expect(panel).toHaveAttribute("aria-labelledby", id!);
    await expect(tab).toHaveAttribute("tabindex", await tab.getAttribute("aria-selected") === "true" ? "0" : "-1");
  }
  const selected = page.getByRole("tab", { selected: true });
  await selected.focus();
  await selected.press("End");
  await expect(tabs.last()).toBeFocused();
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toHaveCount(1);
  await tabs.last().press("ArrowRight");
  await expect(tabs.first()).toBeFocused();
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await tabs.first().press("ArrowLeft");
  await expect(tabs.last()).toBeFocused();
  await tabs.last().press("Home");
  await expect(tabs.first()).toBeFocused();
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
}

test("keys, encryption and practice tabs link panels and support keyboard navigation", async ({ page }) => {
  for (const route of ["keys", "encrypt", "practice"]) {
    await page.getByTestId(`nav-${route}`).click();
    await expect(page.getByRole("tab").first()).toBeVisible();
    await checkTabs(page);
  }
  const comparison = page.getByRole("table");
  await expect(comparison.locator('th[scope="row"]')).toHaveCount(6);
  await expect(comparison.getByRole("rowheader", { name: "Key", exact: true })).toBeVisible();
  await page.getByTestId("tab-glossary").click();
  await expect(page.getByLabel("Search glossary", { exact: true })).toBeVisible();
  await page.getByLabel("Search glossary", { exact: true }).fill("UTXO");
  await expect(page.getByTestId("term-utxo")).toBeVisible();
});

test("public tool fields have persistent labels and interpretation choices announce their state", async ({ page }) => {
  for (const route of ["verify", "keys"]) {
    await page.getByTestId(`nav-${route}`).click();
    const key = page.getByRole("textbox", { name: "Private key", exact: true });
    await key.fill("1010");
    const choices = page.locator(route === "verify" ? '[data-testid^="button-interp-"]' : '[data-testid^="interp-"]');
    await expect(choices).toHaveCount(3);
    await expect(page.locator('button[aria-pressed="true"]').filter({ hasText: /Hex|Decimal|Binary/i })).toHaveCount(1);
    await choices.first().click();
    await expect(choices.first()).toHaveAttribute("aria-pressed", "true");
    await choices.last().click();
    await expect(choices.first()).toHaveAttribute("aria-pressed", "false");
    await expect(choices.last()).toHaveAttribute("aria-pressed", "true");
    if (route === "keys") {
      await expect(page.getByLabel("BIP38 encryption passphrase", { exact: true })).toBeVisible();
      await page.getByTestId("tab-public").click();
      await expect(page.getByRole("textbox", { name: "Public key", exact: true })).toBeVisible();
    }
  }
  await page.getByTestId("nav-decode").click();
  await expect(page.getByLabel("Raw transaction hex", { exact: true })).toBeVisible();
  await page.getByTestId("nav-convert").click();
  await expect(page.getByLabel("Address or public key", { exact: true })).toBeVisible();
  await page.getByTestId("nav-puzzles").click();
  await expect(page.getByLabel("Search puzzles", { exact: true })).toBeVisible();
  await expect(page.getByTestId("filter-unsolved")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("filter-all").click();
  await expect(page.getByTestId("filter-all")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("filter-unsolved").click();
  await expect(page.getByTestId("filter-unsolved")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("filter-all")).toHaveAttribute("aria-pressed", "false");
});

test("manual UTXO fields and removal stay correctly named after adding and deleting inputs", async ({ page }) => {
  await page.getByTestId("nav-build").click();
  await expect(page.getByLabel("Private key", { exact: true })).toBeVisible();
  await page.getByLabel("Private key", { exact: true }).fill("1".padStart(64, "0"));
  await page.getByTestId("button-load-key").click();
  await page.getByTestId("button-add-utxo").click();
  await page.getByTestId("button-add-utxo").click();
  const rows = page.locator('[data-testid^="manual-utxo-"]');
  const count = await rows.count();
  expect(count).toBeGreaterThanOrEqual(2);
  const ids = await rows.locator("input, textarea").evaluateAll((fields) => fields.map((f) => f.id));
  expect(new Set(ids).size).toBe(ids.length);
  for (let i = 0; i < count; i++) {
    for (const field of ["txid", "vout", "value", "scriptPubKey hex", "previous transaction hex"]) {
      await expect(page.getByLabel(new RegExp(`^Input ${i + 1} ${field}`))).toBeVisible();
    }
    await expect(page.getByRole("button", { name: `Remove input ${i + 1}`, exact: true })).toBeVisible();
  }
  await page.getByRole("button", { name: "Remove input 1", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(count - 1);
  await expect(page.getByLabel("Input 1 txid", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: `Remove input ${count}`, exact: true })).toHaveCount(0);
  await expect(page.getByTestId("button-mode-sweep")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("button-mode-send").click();
  await expect(page.getByTestId("button-mode-send")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("button-mode-sweep")).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("button-feemode-absolute").click();
  await expect(page.getByTestId("button-feemode-absolute")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("button-feemode-rate")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByLabel("Absolute fee (sats)", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Locktime", { exact: true })).toBeVisible();
});

test("address disclosures have stable distinct targets and keyboard-operable expanded state", async ({ page }) => {
  await page.addScriptTag({ type: "module", url: "/tests/fixtures/address-disclosure.tsx" });
  const fixture = page.locator("#address-disclosure-test-root");
  const buttons = fixture.locator("button[aria-expanded]");
  await expect(buttons).toHaveCount(2);
  const ids = await buttons.evaluateAll((elements) => elements.map((el) => el.getAttribute("aria-controls")));
  expect(new Set(ids).size).toBe(2);
  for (let i = 0; i < 2; i++) {
    const button = buttons.nth(i);
    const id = await button.getAttribute("aria-controls");
    const content = fixture.locator(`[id="${id}"]`);
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(content).toBeHidden();
    await button.focus();
    await button.press("Enter");
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(content).toBeVisible();
    await expect(button).toHaveAttribute("aria-controls", id!);
    await button.press("Space");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(content).toBeHidden();
    await expect(button).toHaveAttribute("aria-controls", id!);
  }
});

test("practice keeps its transaction across tabs and decoder rows expand with Enter and Space", async ({ page }) => {
  await page.getByTestId("nav-practice").click();
  await page.getByTestId("tab-builder").click();
  await page.getByTestId("button-use-practice-1").click();
  await expect(page.getByTestId("button-sign")).toBeEnabled();
  const destination = await page.getByTestId("input-destination").inputValue();
  await page.getByTestId("tab-glossary").click();
  await page.getByTestId("tab-builder").click();
  await expect(page.getByTestId("input-destination")).toHaveValue(destination);
  await page.getByTestId("button-sign").click();
  await expect(page.getByTestId("button-annot-labelled")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("button-annot-table").click();
  await expect(page.getByTestId("button-annot-table")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("button-annot-labelled")).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("button-open-decoder").click();
  await expect(page.getByRole("heading", { name: "Read every byte" })).toBeVisible();
  const expansion = page.locator('table button[aria-expanded]').first();
  await expect(expansion).toHaveAttribute("aria-expanded", "false");
  await expansion.focus();
  await expansion.press("Enter");
  await expect(expansion).toHaveAttribute("aria-expanded", "true");
  const targets = (await expansion.getAttribute("aria-controls"))!.split(" ");
  for (const id of targets) await expect(page.locator(`[id="${id}"]`)).toBeVisible();
  await expansion.press("Space");
  await expect(expansion).toHaveAttribute("aria-expanded", "false");
  for (const id of targets) await expect(page.locator(`[id="${id}"]`)).toHaveCount(0);
  const selection = page.locator('table button[aria-label^="Select"]').first();
  await page.mouse.move(0, 0);
  await selection.focus();
  await selection.press("Enter");
  await expect(selection.locator("xpath=ancestor::tr")).toHaveClass(/bg-secondary/);
});

test("viewport allows magnification", async ({ page }) => {
  const viewport = await page.locator('meta[name="viewport"]').getAttribute("content");
  expect(viewport).toContain("width=device-width");
  expect(viewport).toContain("initial-scale=1.0");
  expect(viewport).not.toMatch(/maximum-scale|user-scalable\s*=\s*no/);
});
