import type { Pool } from "pg";
import { DuplicateProductSlugError, createSampleProducts, type Product } from "./product.ts";
import type { ProductStore } from "./product-store.ts";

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
const UNIQUE_VIOLATION = "23505";

/**
 * Postgres-backed catalog. It is the persistence engine in every deployed
 * environment; the file store stays available for local runs without a
 * database. The unique index on `slug` is the final authority on slugs.
 */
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
