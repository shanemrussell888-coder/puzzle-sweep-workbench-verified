import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "offline-tools.spec.ts",
  outputDir: "/tmp/sweep-offline-tools-results",
  workers: 1,
  timeout: 60_000,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4180",
    launchOptions: {
      ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
      args: ["--no-sandbox"],
    },
    viewport: { width: 1440, height: 1000 },
  },
  // Exercise production's lazy chunks and dependency/CSS preload behavior.
  webServer: {
    command: "pnpm exec vite preview --config vite.config.ts --host 127.0.0.1",
    url: "http://127.0.0.1:4180",
    env: { PORT: "4180", BASE_PATH: "/" },
    reuseExistingServer: false,
  },
});
