import { defineConfig } from "vitest/config";

/** Tests run against the real Postgres, but inside a throwaway schema so app data is never touched. */
export const TEST_SCHEMA = "vitest_api_server";

function testDatabaseUrl(): string {
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error("DATABASE_URL must be set to run the api-server tests.");
  const u = new URL(base);
  u.searchParams.set("options", `-c search_path=${TEST_SCHEMA}`);
  return u.toString();
}

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    globalSetup: ["./test/global-setup.ts"],
    env: { DATABASE_URL: testDatabaseUrl(), LOG_LEVEL: "silent" },
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
