import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.ROUTE_RETRY_TEST_PORT ?? 4179);
const baseUrl = `http://127.0.0.1:${port}`;
const server = spawn(
  "pnpm",
  ["exec", "vite", "--config", "vite.config.ts", "--host", "127.0.0.1"],
  {
    cwd: packageRoot,
    env: { ...process.env, PORT: String(port), BASE_PATH: "/" },
    stdio: ["ignore", "pipe", "pipe"],
  },
);

let serverOutput = "";
server.stdout.setEncoding("utf8").on("data", (chunk) => { serverOutput += chunk; });
server.stderr.setEncoding("utf8").on("data", (chunk) => { serverOutput += chunk; });

async function waitForServer() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`Vite exited before becoming ready:\n${serverOutput}`);
    }
    try {
      const response = await fetch(baseUrl);
      if (response.ok) return;
    } catch {
      // The dev server has not opened its port yet.
    }
    await delay(200);
  }
  throw new Error(`Vite did not become ready:\n${serverOutput}`);
}

let browser;
const diagnostics = [];
try {
  await waitForServer();
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? "/repl/tools/bin/chromium",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  const page = await browser.newPage();
  page.on("console", (message) => {
    if (message.type() === "error") diagnostics.push(`console error: ${message.text()}`);
  });
  page.on("requestfailed", (request) => {
    diagnostics.push(`failed request: ${request.url()} (${request.failure()?.errorText ?? "unknown"})`);
  });
  page.on("pageerror", (error) => diagnostics.push(`page error: ${error.message}`));
  await page.addInitScript(() => {
    localStorage.setItem("psw.offlineMode", "1");
  });
  await page.goto(baseUrl);

  const termsDialog = page.getByTestId("dialog-terms");
  if (await termsDialog.isVisible()) {
    await page.getByTestId("checkbox-accept-terms").click();
    await page.getByTestId("button-accept-terms").click();
  }

  await page.getByTestId("nav-verify").click();

  // A throwaway scalar-one test key; the test never logs or persists it.
  await page.getByTestId("input-private-key").fill(
    "0000000000000000000000000000000000000000000000000000000000000001",
  );
  const useKeyButton = page.getByTestId("button-use-key");
  await useKeyButton.waitFor({ state: "visible", timeout: 10_000 });
  await useKeyButton.click();
  await page.getByTestId("status-key-held").waitFor({ state: "visible" });

  let routeFailureSimulated = false;
  let securityRouteRequests = 0;
  await page.route("**/src/pages/security.tsx*", async (route) => {
    const url = route.request().url();
    securityRouteRequests += 1;
    diagnostics.push(`security module request: ${url}`);
    if (!routeFailureSimulated) {
      routeFailureSimulated = true;
      diagnostics.push("simulating the first security page load failure");
      await route.abort("failed");
      return;
    }
    diagnostics.push("allowing the security page request");
    await route.continue();
  });

  await page.getByTestId("nav-security").click();
  await page.getByRole("heading", { name: "This page couldn’t load" }).waitFor({
    state: "visible",
    timeout: 10_000,
  });
  assert.equal(routeFailureSimulated, true, "the deferred route request must fail");
  await page.getByRole("button", { name: "Retry page" }).waitFor({ state: "visible" });
  await page.getByTestId("status-key-held").waitFor({ state: "visible" });

  await page.getByRole("button", { name: "Retry page" }).click();
  await page.getByRole("heading", { name: "Security & front-running guide" }).waitFor({
    state: "visible",
    timeout: 10_000,
  });
  await page.getByTestId("status-key-held").waitFor({ state: "visible" });
  assert.ok(securityRouteRequests >= 2, "retry must request the deferred page again");

  console.log("PASS: deferred page retry recovers and preserves the held key.");
} catch (error) {
  console.error(
    error,
    diagnostics.length ? `\nBrowser diagnostics:\n${diagnostics.join("\n")}` : "",
    serverOutput ? `\nVite output:\n${serverOutput}` : "",
  );
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
