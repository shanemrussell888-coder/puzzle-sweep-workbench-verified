import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const rootPackagePath = fileURLToPath(new URL("../../../package.json", import.meta.url));
const workbenchPackagePath = fileURLToPath(new URL("../package.json", import.meta.url));
const analyticsValidationCommand =
  "pnpm --filter @workspace/sweep-workbench run test:analytics";
const analyticsTestCommand =
  "node --test scripts/test-analytics.mjs scripts/test-analytics-provider.mjs";

test("standard validation includes the analytics regression suite", async () => {
  const rootPackage = JSON.parse(await readFile(rootPackagePath, "utf8"));
  const validationSteps = rootPackage.scripts.validate.split("&&").map((step) => step.trim());

  assert.ok(
    validationSteps.includes(analyticsValidationCommand),
    "root validation must run the analytics regression suite",
  );
});

test("analytics regression suite includes provider suppression coverage", async () => {
  const workbenchPackage = JSON.parse(await readFile(workbenchPackagePath, "utf8"));

  assert.equal(
    workbenchPackage.scripts["test:analytics"],
    analyticsTestCommand,
    "analytics tests must run both event and provider regression cases",
  );
});
