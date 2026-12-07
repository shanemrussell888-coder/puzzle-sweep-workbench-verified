import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const localChromium = "/repl/tools/bin/chromium";

export default defineConfig({
  testDir: ".",
  testMatch: "private-key-security.spec.ts",
  outputDir: "/tmp/sweep-workbench-playwright-results",
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4178",
    browserName: "chromium",
    launchOptions: {
      ...(existsSync(localChromium) ? { executablePath: localChromium } : {}),
      args: ["--no-sandbox"],
    },
    viewport: { width: 1440, height: 1000 },
  },
  webServer: {
    command: "pnpm --filter @workspace/sweep-workbench dev",
    url: "http://127.0.0.1:4178",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: {
      PORT: "4178",
      BASE_PATH: "/",
    },
  },
});
