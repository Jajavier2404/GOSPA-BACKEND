import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Pool } from "pg";
import {
  createCategory,
  createProduct,
  DuplicateCategorySlugError,
  DuplicateProductSlugError,
  type Category,
  type Product,
} from "../src/products/service.ts";
import { readMigrations, runMigrations } from "../src/products/postgres.ts";
import { PgCatalogDatabase } from "../src/database.ts";
import { PostgresProductStore } from "../src/products/postgres-store.ts";

const connectionString = process.env.POSTGRES_TEST_DATABASE_URL?.trim();
const skip = connectionString ? false : "POSTGRES_TEST_DATABASE_URL is not configured";

function uniqueSchema(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "")}`;
}

async function withSchema<T>(prefix: string, run: (pool: Pool, schema: string) => Promise<T>): Promise<T> {
  const schema = uniqueSchema(prefix);
  const pool = new Pool({ connectionString: connectionString as string, options: `-c search_path=${schema}` });
  try {
    await pool.query(`CREATE SCHEMA ${schema}`);
    return await run(pool, schema);
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await pool.end();
  }
}

test("the product gallery migration backfills legacy images and limits each product to five images", async () => {
  const migration = (await readMigrations()).find(({ version }) => version === "003_product_images");
  assert.ok(migration);
  assert.match(migration.sql, /SET images = jsonb_build_array\(jsonb_build_object\('url', image_url, 'isPrimary', true\)\)\s+WHERE image_url IS NOT NULL/);
  assert.match(migration.sql, /jsonb_array_length\(images\) <= 5/);
});

test("the product color migration adds a backwards-compatible JSONB hex array", async () => {
  const migration = (await readMigrations()).find(({ version }) => version === "007_product_color_hexes");
  assert.ok(migration);
  assert.match(migration.sql, /ADD COLUMN color_hexes jsonb NOT NULL DEFAULT '\[\]'::jsonb/);
});

test("the category seed migration restores the storefront categories without replacing custom names", async () => {
  const migration = (await readMigrations()).find(({ version }) => version === "004_store_categories");
  assert.ok(migration);
  assert.match(migration.sql, /'cat-devocionales',\s*'devocionales',\s*'Devocionales',\s*1/);
  assert.match(migration.sql, /'cat-pulseras',\s*'pulseras',\s*'Pulseras',\s*2/);
  assert.match(migration.sql, /'cat-collares',\s*'collares',\s*'Collares',\s*3/);
  assert.match(migration.sql, /'cat-aretes',\s*'aretes',\s*'Aretes',\s*4/);
  assert.match(migration.sql, /ON CONFLICT \(slug\) DO UPDATE\s+SET position = EXCLUDED\.position/);
});

test("the migrations apply in order, backfill the legacy images, and keep a custom category name", { skip }, async () => {
  await withSchema("gospa_migrations", async (pool) => {
    const migrations = await readMigrations();
    const galleryMigration = migrations.filter(({ version }) => version === "003_product_images");
    const categorySeedMigration = migrations.filter(({ version }) => version === "004_store_categories");
    assert.equal(galleryMigration.length, 1);
    assert.equal(categorySeedMigration.length, 1);

    const executed = await runMigrations(
      pool,
      migrations.filter(({ version }) => !["003_product_images", "004_store_categories"].includes(version)),
    );
    assert.deepEqual(executed, ["001_create_products", "002_categories", "005_admin_sessions", "006_login_attempts"]);

    await pool.query(
      `INSERT INTO products (id, slug, name, description, category_id, image_url, colors, price_cop, featured, active, sample)
       VALUES ('legacy-image', 'legacy-image', 'Producto anterior', 'Producto existente.', 'cat-devocionales', 'https://images.example/legacy.jpg', '["Azul"]'::jsonb, NULL, false, true, false)`,
    );

    assert.deepEqual(await runMigrations(pool, galleryMigration), ["003_product_images"]);
    const backfilled = await pool.query("SELECT images FROM products WHERE id = 'legacy-image'");
    assert.deepEqual(backfilled.rows[0].images, [
      { url: "https://images.example/legacy.jpg", isPrimary: true },
    ]);

    await pool.query("UPDATE categories SET name = 'Collares artesanales', active = false, position = 20 WHERE slug = 'collares'");
    assert.deepEqual(await runMigrations(pool, categorySeedMigration), ["004_store_categories"]);
    const preservedCategory = await pool.query("SELECT name, active, position FROM categories WHERE slug = 'collares'");
    assert.deepEqual(preservedCategory.rows, [{ name: "Collares artesanales", active: false, position: 3 }]);

    await pool.query("UPDATE categories SET name = 'Collares', active = true, position = 3 WHERE slug = 'collares'");
    assert.deepEqual(await runMigrations(pool, migrations), []);
  });
});

test("the postgres catalog round-trips products and categories", { skip }, async () => {
  await withSchema("gospa_catalog", async (pool) => {
    await runMigrations(pool, await readMigrations());

    const store = new PostgresProductStore(new PgCatalogDatabase(pool));
    await store.ensureSeeded();

    const seeded = await store.list();
    assert.equal(seeded.length, 5);
    assert.ok(seeded.filter((product) => product.sample).every((product) => product.priceCop === null));
    assert.deepEqual(seeded.filter((product) => product.sample).map((product) => product.slug), [
      "rosario-de-muestra",
      "medalla-de-muestra",
      "pulsera-de-muestra",
      "collar-de-muestra",
      "aretes-de-muestra",
    ]);
    assert.ok(seeded.every((product) => product.category.length > 0 && product.categoryId.length > 0));

    const categories = await store.listCategories();
    assert.deepEqual(categories.map((category) => category.name), ["Devocionales", "Pulseras", "Collares", "Aretes"]);
    assert.deepEqual((await store.listCategories({ activeOnly: true })).map((category) => category.name), categories.map((category) => category.name));
    const devocionales = categories.find((category) => category.name === "Devocionales");
    assert.ok(devocionales);

    const found = await store.findBySlug("rosario-de-muestra");
    assert.ok(found);
    assert.deepEqual(found.colors, ["Azul", "Dorado"]);
    assert.equal(found.category, "Devocionales");
    assert.equal(found.categorySlug, "devocionales");
    assert.deepEqual(found.images, []);
    assert.equal(await store.findBySlug("no-existe"), undefined);

    const created = createProduct({
      name: "Pulsera de plata",
      description: "Pieza de prueba.",
      categoryId: devocionales.id,
      imageUrl: null,
      images: [
        { url: "https://images.example/front.jpg", isPrimary: false },
        { url: "b2:catalog/back.jpg", isPrimary: true },
      ],
      colors: ["Plata"],
      colorHexes: ["#C5A658"],
      priceCop: 45000,
      featured: false,
      active: true,
      sample: false,
    }, seeded);
    const stored = await store.create(created);
    assert.equal(stored.slug, "pulsera-de-plata");
    assert.equal(stored.priceCop, 45000);
    assert.deepEqual(stored.colors, ["Plata"]);
    assert.deepEqual(stored.colorHexes, ["#C5A658"]);
    assert.equal(stored.category, "Devocionales");
    assert.equal(stored.categoryId, devocionales.id);
    assert.equal(stored.imageUrl, "b2:catalog/back.jpg");
    assert.deepEqual(stored.images, created.images);

    await assert.rejects(
      () => store.create({ ...created, id: "another-id" }),
      DuplicateProductSlugError,
    );

    const deactivated: Product = { ...stored, active: false, updatedAt: new Date().toISOString() };
    const replaced = await store.replace(stored.id, deactivated);
    assert.equal(replaced?.active, false);
    assert.equal(await store.replace("missing-id", deactivated), undefined);

    const category: Category = createCategory({ name: "Anillos", position: 9, active: true }, categories);
    const savedCategory = await store.createCategory(category);
    assert.equal(savedCategory.slug, "anillos");
    assert.equal(savedCategory.position, 9);
    await assert.rejects(
      () => store.createCategory({ ...category, id: "otro-id" }),
      DuplicateCategorySlugError,
    );
    assert.ok(await store.findCategoryByName("anillos"));

    const hidden = await store.replaceCategory(savedCategory.id, { ...savedCategory, active: false });
    assert.equal(hidden?.active, false);
    assert.ok(!(await store.listCategories({ activeOnly: true })).some((item) => item.id === savedCategory.id));

    await store.ensureSeeded();
    assert.equal((await store.list()).length, 6);
  });
});
