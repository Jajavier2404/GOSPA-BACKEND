import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { Pool } from "pg";
import { DuplicateProductSlugError, createSampleProducts, type Product } from "./service.ts";
import { createPostgresPool, readPostgresSettings, readMigrations, runMigrations } from "./postgres.ts";

const UNIQUE_VIOLATION = "23505";

/**
 * How the API reads and writes products. The HTTP layer only knows this
 * contract, so the storage engine stays a deployment detail.
 */
export interface ProductStore {
  list(): Promise<Product[]>;
  findBySlug(slug: string): Promise<Product | undefined>;
  create(product: Product): Promise<void>;
  replace(id: string, product: Product): Promise<boolean>;
}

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
export async function openStore(options: CatalogOptions): Promise<OpenedCatalog> {
  const settings = options.environment
    ? readPostgresSettings({ ...options.environment, DATABASE_URL: options.databaseUrl })
    : readPostgresSettings({ DATABASE_URL: options.databaseUrl });
  const connectionString = options.databaseUrl ?? settings?.connectionString;
  if (connectionString) {
    return openPostgresStore({
      connectionString,
      maxConnections: settings?.maxConnections ?? 10,
      migrationConnectionString: options.databaseUrlUnpooled,
    });
  }
  const store = await openFileStore(options.dataFile);
  return { store, engine: "json", close: async () => undefined };
}

// --- Postgres --------------------------------------------------------------

interface ProductRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  image_url: string | null;
  colors: string[];
  price_cop: number | null;
  featured: boolean;
  active: boolean;
  sample: boolean;
  created_at: Date;
  updated_at: Date;
}

const SELECT_COLUMNS = "id, slug, name, description, category, image_url, colors, price_cop, featured, active, sample, created_at, updated_at";
const INSERT_COLUMNS = "id, slug, name, description, category, image_url, colors, price_cop, featured, active, sample, created_at, updated_at";

export class PostgresProductStore implements ProductStore {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async list(): Promise<Product[]> {
    const result = await this.pool.query<ProductRow>(
      `SELECT ${SELECT_COLUMNS} FROM products ORDER BY created_at ASC, id ASC`,
    );
    return result.rows.map(toProduct);
  }

  async findBySlug(slug: string): Promise<Product | undefined> {
    const result = await this.pool.query<ProductRow>(
      `SELECT ${SELECT_COLUMNS} FROM products WHERE slug = $1 LIMIT 1`,
      [slug],
    );
    const row = result.rows[0];
    return row ? toProduct(row) : undefined;
  }

  async create(product: Product): Promise<void> {
    try {
      await this.pool.query(
        `INSERT INTO products (${INSERT_COLUMNS})
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13)`,
        [
          product.id,
          product.slug,
          product.name,
          product.description,
          product.category,
          product.imageUrl,
          JSON.stringify(product.colors),
          product.priceCop,
          product.featured,
          product.active,
          product.sample,
          product.createdAt,
          product.updatedAt,
        ],
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw new DuplicateProductSlugError();
      throw error;
    }
  }

  async replace(id: string, product: Product): Promise<boolean> {
    try {
      const result = await this.pool.query(
        `UPDATE products
         SET slug = $2, name = $3, description = $4, category = $5, image_url = $6,
             colors = $7::jsonb, price_cop = $8, featured = $9, active = $10, sample = $11,
             updated_at = $12
         WHERE id = $1`,
        [
          id,
          product.slug,
          product.name,
          product.description,
          product.category,
          product.imageUrl,
          JSON.stringify(product.colors),
          product.priceCop,
          product.featured,
          product.active,
          product.sample,
          product.updatedAt,
        ],
      );
      return (result.rowCount ?? 0) > 0;
    } catch (error) {
      if (isUniqueViolation(error)) throw new DuplicateProductSlugError();
      throw error;
    }
  }

  /**
   * Seeds the five illustrative samples when the table is empty, mirroring the
   * first-run behaviour of the file store.
   */
  async ensureSeeded(): Promise<void> {
    const { rows } = await this.pool.query<{ count: string }>("SELECT count(*)::text AS count FROM products");
    if (Number(rows[0]?.count ?? "0") > 0) return;
    for (const product of createSampleProducts()) {
      await this.pool.query(
        `INSERT INTO products (${INSERT_COLUMNS})
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (id) DO NOTHING`,
        [
          product.id,
          product.slug,
          product.name,
          product.description,
          product.category,
          product.imageUrl,
          JSON.stringify(product.colors),
          product.priceCop,
          product.featured,
          product.active,
          product.sample,
          product.createdAt,
          product.updatedAt,
        ],
      );
    }
  }
}

async function openPostgresStore(options: {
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

function toProduct(row: ProductRow): Product {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    category: row.category,
    imageUrl: row.image_url,
    colors: Array.isArray(row.colors) ? row.colors.map(String) : [],
    priceCop: row.price_cop,
    featured: row.featured,
    active: row.active,
    sample: row.sample,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code: string }).code === UNIQUE_VIOLATION;
}

// --- File (local fallback) -------------------------------------------------

class FileStore implements ProductStore {
  private queue: Promise<void> = Promise.resolve();
  private readonly filePath: string;
  private products: Product[];

  constructor(filePath: string, products: Product[]) {
    this.filePath = filePath;
    this.products = products;
  }

  async list(): Promise<Product[]> {
    await this.queue;
    return structuredClone(this.products);
  }

  async findBySlug(slug: string): Promise<Product | undefined> {
    await this.queue;
    const product = this.products.find((product) => product.slug === slug);
    return product ? structuredClone(product) : undefined;
  }

  async create(product: Product): Promise<void> {
    await this.mutate((products) => {
      if (products.some((existing) => existing.slug === product.slug)) throw new DuplicateProductSlugError();
      return [...products, product];
    });
  }

  async replace(id: string, product: Product): Promise<boolean> {
    let replaced = false;
    await this.mutate((products) => {
      if (products.some((existing) => existing.id !== id && existing.slug === product.slug)) {
        throw new DuplicateProductSlugError();
      }
      return products.map((existing) => {
        if (existing.id !== id) return existing;
        replaced = true;
        return product;
      });
    });
    return replaced;
  }

  private async mutate(change: (products: Product[]) => Product[]): Promise<void> {
    const operation = this.queue.then(async () => {
      const next = change(this.products);
      await atomicWrite(this.filePath, next);
      this.products = next;
    });
    this.queue = operation.catch(() => undefined);
    await operation;
  }
}

async function openFileStore(filePath: string): Promise<FileStore> {
  const resolvedPath = resolve(filePath);
  await mkdir(dirname(resolvedPath), { recursive: true });
  let products: Product[];
  try {
    products = JSON.parse(await readFile(resolvedPath, "utf8")) as Product[];
    if (!Array.isArray(products)) throw new Error("Product data must be an array.");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    products = createSampleProducts();
    await atomicWrite(resolvedPath, products);
  }
  return new FileStore(resolvedPath, products);
}

async function atomicWrite(filePath: string, products: Product[]): Promise<void> {
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(products, null, 2)}\n`, { flag: "wx" });
  await rename(temporaryPath, filePath);
}
