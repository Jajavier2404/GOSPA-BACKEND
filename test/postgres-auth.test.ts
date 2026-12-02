import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Pool } from "pg";
import { PgCatalogDatabase } from "../src/database.ts";
import { PostgresAdminSessions, PostgresLoginThrottle } from "../src/auth/postgres.ts";

const connectionString = process.env.POSTGRES_TEST_DATABASE_URL?.trim();
const secret = "test-only-session-secret-with-at-least-32-characters";
const skip = connectionString ? false : "POSTGRES_TEST_DATABASE_URL is not configured";

/**
 * A Worker runs many instances that share nothing but the database, so the
 * sessions and the sign-in attempts have to live there. These tests use two
 * independent connections to prove that one instance sees what the other one
 * wrote.
 */
test("an administrator session is valid in every instance and is revoked everywhere", { skip }, async () => {
  const schema = `gospa_auth_${randomUUID().replace(/-/g, "")}`;
  const firstPool = new Pool({ connectionString: connectionString as string, options: `-c search_path=${schema}` });
  const secondPool = new Pool({ connectionString: connectionString as string, options: `-c search_path=${schema}` });
  try {
    await firstPool.query(`CREATE SCHEMA ${schema}`);

    const sessions = new PostgresAdminSessions(new PgCatalogDatabase(firstPool), secret);
    const otherInstance = new PostgresAdminSessions(new PgCatalogDatabase(secondPool), secret);

    const token = await sessions.issue();
    assert.equal(await sessions.isActive(token), true);
    assert.equal(await otherInstance.isActive(token), true);

    await otherInstance.revoke(token);
    assert.equal(await sessions.isActive(token), false);
    assert.equal(await otherInstance.isActive(token), false);
  } finally {
    await firstPool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await firstPool.end();
    await secondPool.end();
  }
});

test("the sign-in attempts are counted in every instance", { skip }, async () => {
  const schema = `gospa_auth_${randomUUID().replace(/-/g, "")}`;
  const firstPool = new Pool({ connectionString: connectionString as string, options: `-c search_path=${schema}` });
  const secondPool = new Pool({ connectionString: connectionString as string, options: `-c search_path=${schema}` });
  try {
    await firstPool.query(`CREATE SCHEMA ${schema}`);

    const throttle = new PostgresLoginThrottle(new PgCatalogDatabase(firstPool));
    const otherInstance = new PostgresLoginThrottle(new PgCatalogDatabase(secondPool));

    assert.equal(await throttle.retryAfterSeconds("203.0.113.9"), undefined);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await throttle.recordFailure("203.0.113.9");
    }
    const retryAfter = await otherInstance.retryAfterSeconds("203.0.113.9");
    assert.ok(retryAfter !== undefined && retryAfter > 0);

    await otherInstance.reset("203.0.113.9");
    assert.equal(await throttle.retryAfterSeconds("203.0.113.9"), undefined);
  } finally {
    await firstPool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await firstPool.end();
    await secondPool.end();
  }
});
