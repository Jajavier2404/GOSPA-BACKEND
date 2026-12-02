import type { Pool } from "pg";
import { createPostgresPool, readPostgresSettings, readMigrations, runMigrations } from "./postgres.ts";
import {
  DuplicateCategorySlugError,
  DuplicateProductSlugError,
  createSampleProducts,
  type Category,
  type Product,
  type ProductImage,
} from "./service.ts";

const UNIQUE_VIOLATION = "23505";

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

// --- Postgres --------------------------------------------------------------

interface ProductRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  category_id: string;
  category_slug: string;
  image_url: string | null;
  images: ProductImage[] | string | undefined;
  colors: string[];
  price_cop: number | null;
  featured: boolean;
  active: boolean;
  sample: boolean;
  created_at: Date;
  updated_at: Date;
}

interface CategoryRow {
  id: string;
  slug: string;
  name: string;
  position: number;
  active: boolean;
  created_at: Date;
  updated_at: Date;
}

const SELECT_PRODUCTS = `
  SELECT p.id, p.slug, p.name, p.description, p.category_id, c.name AS category, c.slug AS category_slug,
          p.image_url, p.images, p.colors, p.price_cop, p.featured, p.active, p.sample, p.created_at, p.updated_at
  FROM products p
  JOIN categories c ON c.id = p.category_id
`;
const SELECT_CATEGORIES = "id, slug, name, position, active, created_at, updated_at";

export class PostgresProductStore implements ProductStore {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async list(): Promise<Product[]> {
    const result = await this.pool.query<ProductRow>(
      `${SELECT_PRODUCTS} ORDER BY p.created_at ASC, p.id ASC`,
    );
    return result.rows.map(toProduct);
  }

  async findBySlug(slug: string): Promise<Product | undefined> {
    const result = await this.pool.query<ProductRow>(
      `${SELECT_PRODUCTS} WHERE p.slug = $1 LIMIT 1`,
      [slug],
    );
    const row = result.rows[0];
    return row ? toProduct(row) : undefined;
  }

  async create(product: Product): Promise<Product> {
    try {
      const result = await this.pool.query<ProductRow>(
        `INSERT INTO products (id, slug, name, description, category_id, image_url, images, colors, price_cop, featured, active, sample, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11, $12, $13, $14)
         RETURNING id, slug, name, description, category_id, image_url, images, colors, price_cop, featured, active, sample, created_at, updated_at`,
        [
          product.id,
          product.slug,
          product.name,
          product.description,
          product.categoryId,
          product.imageUrl,
          JSON.stringify(product.images),
          JSON.stringify(product.colors),
          product.priceCop,
          product.featured,
          product.active,
          product.sample,
          product.createdAt,
          product.updatedAt,
        ],
      );
      return await this.findBySlug(product.slug) as Product;
    } catch (error) {
      if (isUniqueViolation(error)) throw new DuplicateProductSlugError();
      throw error;
    }
  }

  async replace(id: string, product: Product): Promise<Product | undefined> {
    try {
      const result = await this.pool.query(
        `UPDATE products
         SET slug = $2, name = $3, description = $4, category_id = $5, image_url = $6, images = $7::jsonb,
             colors = $8::jsonb, price_cop = $9, featured = $10, active = $11, sample = $12,
             updated_at = $13
         WHERE id = $1
         RETURNING slug`,
        [
          id,
          product.slug,
          product.name,
          product.description,
          product.categoryId,
          product.imageUrl,
          JSON.stringify(product.images),
          JSON.stringify(product.colors),
          product.priceCop,
          product.featured,
          product.active,
          product.sample,
          product.updatedAt,
        ],
      );
      if ((result.rowCount ?? 0) === 0) return undefined;
      return await this.findBySlug(product.slug);
    } catch (error) {
      if (isUniqueViolation(error)) throw new DuplicateProductSlugError();
      throw error;
    }
  }

  async listCategories(options?: { activeOnly?: boolean }): Promise<Category[]> {
    const filter = options?.activeOnly ? "WHERE active" : "";
    const result = await this.pool.query<CategoryRow>(
      `SELECT ${SELECT_CATEGORIES} FROM categories ${filter} ORDER BY position ASC, name ASC`,
    );
    return result.rows.map(toCategory);
  }

  async findCategoryById(id: string): Promise<Category | undefined> {
    const result = await this.pool.query<CategoryRow>(
      `SELECT ${SELECT_CATEGORIES} FROM categories WHERE id = $1 LIMIT 1`,
      [id],
    );
    const row = result.rows[0];
    return row ? toCategory(row) : undefined;
  }

  async findCategoryByName(name: string): Promise<Category | undefined> {
    const result = await this.pool.query<CategoryRow>(
      `SELECT ${SELECT_CATEGORIES} FROM categories WHERE lower(name) = lower($1) LIMIT 1`,
      [name],
    );
    const row = result.rows[0];
    return row ? toCategory(row) : undefined;
  }

  async createCategory(category: Category): Promise<Category> {
    try {
      await this.pool.query(
        `INSERT INTO categories (id, slug, name, position, active, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          category.id,
          category.slug,
          category.name,
          category.position,
          category.active,
          category.createdAt,
          category.updatedAt,
        ],
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw new DuplicateCategorySlugError();
      throw error;
    }
    return (await this.findCategoryById(category.id)) as Category;
  }

  async replaceCategory(id: string, category: Category): Promise<Category | undefined> {
    try {
      const result = await this.pool.query(
        `UPDATE categories
         SET slug = $2, name = $3, position = $4, active = $5, updated_at = $6
         WHERE id = $1
         RETURNING id`,
        [id, category.slug, category.name, category.position, category.active, category.updatedAt],
      );
      if ((result.rowCount ?? 0) === 0) return undefined;
      return await this.findCategoryById(id);
    } catch (error) {
      if (isUniqueViolation(error)) throw new DuplicateCategorySlugError();
      throw error;
    }
  }

  /**
   * Seeds the five illustrative samples when the table is empty, mirroring the
   * first-run behaviour of a fresh installation.
   */
  async ensureSeeded(): Promise<void> {
    const { rows } = await this.pool.query<{ count: string }>("SELECT count(*)::text AS count FROM products");
    if (Number(rows[0]?.count ?? "0") > 0) return;
    for (const sample of createSampleProducts()) {
      let category = await this.findCategoryByName(sample.category);
      if (!category) {
        category = await this.createCategory({
          id: `cat-${sample.categorySlug}`,
          slug: sample.categorySlug,
          name: sample.category,
          position: 100,
          active: true,
          createdAt: sample.createdAt,
          updatedAt: sample.updatedAt,
        });
      }
      await this.pool.query(
        `INSERT INTO products (id, slug, name, description, category_id, image_url, images, colors, price_cop, featured, active, sample, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11, $12, $13, $14)
         ON CONFLICT (id) DO NOTHING`,
        [
          sample.id,
          sample.slug,
          sample.name,
          sample.description,
          category.id,
          sample.imageUrl,
          JSON.stringify(sample.images),
          JSON.stringify(sample.colors),
          sample.priceCop,
          sample.featured,
          sample.active,
          sample.sample,
          sample.createdAt,
          sample.updatedAt,
        ],
      );
    }
  }
}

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
  const images = readProductImages(row.images, row.image_url);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    category: row.category,
    categoryId: row.category_id,
    categorySlug: row.category_slug,
    imageUrl: images.find((image) => image.isPrimary)?.url ?? row.image_url,
    images,
    colors: Array.isArray(row.colors) ? row.colors.map(String) : [],
    priceCop: row.price_cop,
    featured: row.featured,
    active: row.active,
    sample: row.sample,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function readProductImages(value: ProductRow["images"], legacyImageUrl: string | null): ProductImage[] {
  let images: unknown = value;
  if (typeof images === "string") {
    try {
      images = JSON.parse(images);
    } catch {
      images = [];
    }
  }
  if (Array.isArray(images)) {
    const valid = images.filter((image): image is ProductImage =>
      Boolean(image)
      && typeof image === "object"
      && typeof (image as ProductImage).url === "string"
      && typeof (image as ProductImage).isPrimary === "boolean",
    );
    if (valid.length > 0) return valid;
  }
  return legacyImageUrl ? [{ url: legacyImageUrl, isPrimary: true }] : [];
}

function toCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    position: row.position,
    active: row.active,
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
