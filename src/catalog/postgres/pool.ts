import { Pool } from "pg";

export interface PostgresConnectionSettings {
  connectionString: string;
  maxConnections: number;
}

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
