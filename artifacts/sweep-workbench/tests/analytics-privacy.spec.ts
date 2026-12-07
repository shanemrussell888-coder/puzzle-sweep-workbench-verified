import { expect, test, type Page } from "@playwright/test";

async function installCustomTrackerSpy(page: Page, doNotTrack: "1" | undefined) {
  await page.addInitScript((dnt) => {
    Object.defineProperty(navigator, "doNotTrack", {
      configurable: true,
      get: () => dnt,
    });

    Object.defineProperty(window, "__testCustomTrackerCalls", {
      configurable: false,
      value: [],
    });

    Object.defineProperty(window, "umami", {
      configurable: true,
      value: {
        track(name: string, data?: Record<string, string | number | boolean>) {
          (window as typeof window & { __testCustomTrackerCalls: unknown[] }).__testCustomTrackerCalls
            .push({ name, data });
        },
      },
    });
  }, doNotTrack);
}

async function acceptTermsAndSelectPracticeTab(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("dialog-terms")).toBeVisible();
  await page.getByTestId("checkbox-accept-terms").click();
  await page.getByTestId("button-accept-terms").click();
  await expect(page.getByTestId("dialog-terms")).toHaveCount(0);

  await page.getByTestId("nav-practice").click();
  await expect(page.getByRole("tab", { name: "Start here" })).toBeVisible();
  await page.getByTestId("tab-glossary").click();
  await expect(page.getByTestId("tab-glossary")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Search glossary", { exact: true })).toBeVisible();
}

async function customTrackerCalls(page: Page) {
  return page.evaluate(
    () => (window as typeof window & { __testCustomTrackerCalls: unknown[] }).__testCustomTrackerCalls,
  );
}

test("DNT suppresses custom events while terms and practice remain usable", async ({ page }) => {
  await installCustomTrackerSpy(page, "1");
  await acceptTermsAndSelectPracticeTab(page);

  expect(await customTrackerCalls(page)).toEqual([]);
});

test("DNT-unset control records only the expected allowlisted custom events", async ({ page }) => {
  await installCustomTrackerSpy(page, undefined);
  await acceptTermsAndSelectPracticeTab(page);

  expect(await customTrackerCalls(page)).toEqual([
    { name: "terms_accepted" },
    { name: "practice_section_selected", data: { section: "glossary" } },
  ]);
});
