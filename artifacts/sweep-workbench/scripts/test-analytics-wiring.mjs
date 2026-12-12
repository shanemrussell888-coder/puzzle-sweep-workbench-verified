import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const rootPackagePath = fileURLToPath(new URL("../../../package.json", import.meta.url));
const workbenchPackagePath = fileURLToPath(new URL("../package.json", import.meta.url));
const analyticsValidationCommand =
  "pnpm --filter @workspace/sweep-workbench run test:analytics";
const analyticsTestCommand =
  "node --test --test-concurrency=1 scripts/test-analytics.mjs scripts/test-analytics-provider.mjs scripts/test-dashboard-summary-recovery.mjs";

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
  const tokens = workbenchPackage.scripts["test:analytics"].trim().split(/\s+/);

  assert.equal(tokens[0], "node", "analytics tests must run with node --test");
  assert.ok(tokens.includes("--test"), "analytics tests must run with node --test");
  assert.ok(tokens.includes("--test-concurrency=1"),
    "analytics files must run sequentially to avoid shared Vite-port conflicts");
  assert.ok(
    tokens.includes("scripts/test-analytics.mjs")
      && tokens.includes("scripts/test-analytics-provider.mjs")
      && tokens.includes("scripts/test-dashboard-summary-recovery.mjs"),
    "analytics tests must run event, provider and dashboard recovery regression cases",
  );
  assert.equal(workbenchPackage.scripts["test:analytics"], analyticsTestCommand,
    "analytics tests must use the configured regression files and serial runner");
});
