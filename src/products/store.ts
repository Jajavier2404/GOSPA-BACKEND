import type { Pool } from "pg";
import { PgCatalogDatabase } from "../database.ts";
import { createPostgresPool, readPostgresSettings, readMigrations, runMigrations } from "./postgres.ts";
import { PostgresProductStore } from "./postgres-store.ts";
import type { Category, Product } from "./service.ts";

export { PostgresProductStore } from "./postgres-store.ts";

/**
 * How the API reads and writes the catalog. The HTTP layer only knows this
 * contract, so the storage engine stays a deployment detail.
 */
export interface ProductStore {
  list(): Promise<Product[]>;
  findBySlug(slug: string): Promise<Product | undefined>;
  create(product: Product): Promise<Product>;
  replace(id: string, product: Product): Promise<Product | undefined>;
  listCategories(options?: { activeOnly?: boolean }): Promise<Category[]>;
  findCategoryById(id: string): Promise<Category | undefined>;
  findCategoryByName(name: string): Promise<Category | undefined>;
  createCategory(category: Category): Promise<Category>;
  replaceCategory(id: string, category: Category): Promise<Category | undefined>;
}

export interface CatalogOptions {
  databaseUrl?: string;
  databaseUrlUnpooled?: string;
  environment?: NodeJS.ProcessEnv;
}

export interface OpenedCatalog {
  store: ProductStore;
  engine: "postgres";
  close(): Promise<void>;
}

/**
 * Opens the catalog on a Node server: a pooled connection, the pending
 * migrations, and the samples of a fresh installation.
 */
export async function openStore(options: CatalogOptions): Promise<OpenedCatalog> {
  const settings = options.environment
    ? readPostgresSettings({ ...options.environment, DATABASE_URL: options.databaseUrl })
    : readPostgresSettings({ DATABASE_URL: options.databaseUrl });
  const connectionString = options.databaseUrl ?? settings?.connectionString;
  if (!connectionString) {
    throw new Error("DATABASE_URL must be configured: the catalog lives in Postgres.");
  }
  const pool = createPostgresPool({
    connectionString,
    maxConnections: settings?.maxConnections ?? 10,
  });
  await applyMigrations(pool, options.databaseUrlUnpooled);
  const store = new PostgresProductStore(new PgCatalogDatabase(pool));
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
