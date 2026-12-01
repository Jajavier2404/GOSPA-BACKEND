import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

export interface PostgresConnectionSettings {
  connectionString: string;
  maxConnections: number;
}

const MIGRATIONS_DIRECTORY = fileURLToPath(new URL("./migrations/", import.meta.url));

/**
 * Reads the Postgres connection settings from the environment. `DATABASE_URL`
 * carries the pooled connection used by the application; `DATABASE_URL_UNPOOLED`
 * carries the direct connection used for migrations.
 */
export function readPostgresSettings(environment: NodeJS.ProcessEnv = process.env): PostgresConnectionSettings | undefined {
  const connectionString = environment.DATABASE_URL?.trim();
  if (!connectionString) return undefined;
  const requestedMax = Number(environment.DATABASE_POOL_MAX ?? 10);
  const maxConnections = Number.isInteger(requestedMax) && requestedMax > 0 ? Math.min(requestedMax, 50) : 10;
  return { connectionString, maxConnections };
}

export function createPostgresPool(settings: PostgresConnectionSettings): Pool {
  return new Pool({
    connectionString: settings.connectionString,
    max: settings.maxConnections,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

/**
 * Reads the versioned SQL migrations shipped with the service. The file name
 * is the version and the files are applied in lexical order.
 */
export async function readMigrations(directory: string = MIGRATIONS_DIRECTORY): Promise<{ version: string; sql: string }[]> {
  const entries = await readdir(directory);
  const migrations: { version: string; sql: string }[] = [];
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
export async function runMigrations(pool: Pool, migrations: { version: string; sql: string }[]): Promise<string[]> {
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
