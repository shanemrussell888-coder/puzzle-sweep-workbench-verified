/*
 * Creates a fresh, isolated schema with the app's tables (generated from the Drizzle schema so
 * it never drifts) before the test run, and drops it afterwards.
 */
import pg from "pg";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import * as schema from "@workspace/db/schema";
import { TEST_SCHEMA } from "../vitest.config";

async function withClient<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function setup() {
  const statements = await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema));
  await withClient(async (c) => {
    await c.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
    await c.query(`CREATE SCHEMA ${TEST_SCHEMA}`);
    await c.query(`SET search_path TO ${TEST_SCHEMA}`);
    // drizzle-kit qualifies foreign-key targets with "public"; keep them inside the test schema.
    for (const s of statements) await c.query(s.replaceAll('"public".', ""));
  });
}

export async function teardown() {
  await withClient((c) => c.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`));
}
