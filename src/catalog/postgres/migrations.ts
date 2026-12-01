import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Pool } from "pg";

export interface Migration {
  version: string;
  sql: string;
}

const MIGRATIONS_DIRECTORY = fileURLToPath(new URL("./migrations/", import.meta.url));

/**
 * Reads the versioned SQL migrations shipped with the service. The file name
 * is the version and the files are applied in lexical order.
 */
export async function readMigrations(directory: string = MIGRATIONS_DIRECTORY): Promise<Migration[]> {
  const entries = await readdir(directory);
  const migrations: Migration[] = [];
  for (const entry of entries.filter((name) => name.endsWith(".sql")).sort()) {
    migrations.push({
      version: entry.replace(/\.sql$/, ""),
      sql: await readFile(new URL(`${entry}`, `file://${directory.replace(/\\/g, "/")}`), "utf8"),
    });
  }
  return migrations;
}

/**
 * Applies every migration that is not recorded yet. Each migration runs in its
 * own transaction together with the bookkeeping row, so a failure never leaves
 * a half-applied schema behind.
 */
export async function runMigrations(pool: Pool, migrations: Migration[]): Promise<string[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const applied = new Set(
    (await pool.query<{ version: string }>("SELECT version FROM schema_migrations")).rows.map((row) => row.version),
  );
  const executed: string[] = [];
  for (const migration of migrations) {
    if (applied.has(migration.version)) continue;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(migration.sql);
      await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [migration.version]);
      await client.query("COMMIT");
      executed.push(migration.version);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  return executed;
}
