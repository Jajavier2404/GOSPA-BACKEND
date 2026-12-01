import type { Pool } from "pg";
import type { ProductStore } from "./product-store.ts";
import { JsonProductStore } from "./json-product-store.ts";
import { PostgresProductStore } from "./postgres-product-store.ts";
import { readMigrations, runMigrations } from "./postgres/migrations.ts";
import { createPostgresPool, readPostgresSettings } from "./postgres/pool.ts";

export interface CatalogOptions {
  dataFile: string;
  databaseUrl?: string;
  databaseUrlUnpooled?: string;
  environment?: NodeJS.ProcessEnv;
}

export interface OpenedCatalog {
  store: ProductStore;
  engine: "postgres" | "json";
  close(): Promise<void>;
}

/**
 * Opens the catalog on the engine the environment asks for. Postgres is used
 * whenever `DATABASE_URL` is configured, which is every deployed environment;
 * the file store keeps local runs working without a database.
 */
export async function openCatalog(options: CatalogOptions): Promise<OpenedCatalog> {
  const settings = options.environment
    ? readPostgresSettings({ ...options.environment, DATABASE_URL: options.databaseUrl })
    : readPostgresSettings({ DATABASE_URL: options.databaseUrl });
  const connectionString = options.databaseUrl ?? settings?.connectionString;
  if (connectionString) {
    return openPostgresCatalog({
      connectionString,
      maxConnections: settings?.maxConnections ?? 10,
      migrationConnectionString: options.databaseUrlUnpooled,
    });
  }
  const store = await JsonProductStore.open(options.dataFile);
  return { store, engine: "json", close: async () => undefined };
}

async function openPostgresCatalog(options: {
  connectionString: string;
  maxConnections: number;
  migrationConnectionString?: string;
}): Promise<OpenedCatalog> {
  const pool = createPostgresPool({
    connectionString: options.connectionString,
    maxConnections: options.maxConnections,
  });
  await applyMigrations(pool, options.migrationConnectionString);
  const store = new PostgresProductStore(pool);
  await store.ensureSeeded();
  return {
    store,
    engine: "postgres",
    close: async () => {
      await pool.end();
    },
  };
}

async function applyMigrations(pool: Pool, migrationConnectionString?: string): Promise<void> {
  const migrations = await readMigrations();
  if (!migrationConnectionString) {
    await runMigrations(pool, migrations);
    return;
  }
  const migrationPool = createPostgresPool({
    connectionString: migrationConnectionString,
    maxConnections: 1,
  });
  try {
    await runMigrations(migrationPool, migrations);
  } finally {
    await migrationPool.end();
  }
}
