import { readMigrations, runMigrations } from "../catalog/postgres/migrations.ts";
import { createPostgresPool } from "../catalog/postgres/pool.ts";

/**
 * Applies the pending catalog migrations. Migrations must run against a
 * direct connection, so `DATABASE_URL_UNPOOLED` wins over `DATABASE_URL`.
 */
const connectionString = process.env.DATABASE_URL_UNPOOLED?.trim() || process.env.DATABASE_URL?.trim();
if (!connectionString) {
  console.error("DATABASE_URL_UNPOOLED or DATABASE_URL must be configured to run the migrations.");
  process.exit(1);
}

const pool = createPostgresPool({ connectionString, maxConnections: 1 });
try {
  const executed = await runMigrations(pool, await readMigrations());
  console.log(executed.length ? `Applied migrations: ${executed.join(", ")}` : "The catalog schema is already up to date.");
} finally {
  await pool.end();
}
