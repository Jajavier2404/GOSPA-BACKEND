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
import { PostgresProductStore } from "../src/products/store.ts";

const connectionString = process.env.POSTGRES_TEST_DATABASE_URL?.trim();

test("the postgres catalog applies migrations and round-trips products and categories", { skip: connectionString ? false : "POSTGRES_TEST_DATABASE_URL is not configured" }, async () => {
  const schema = `gospa_test_${randomUUID().replace(/-/g, "")}`;
  const pool = new Pool({ connectionString: connectionString as string, options: `-c search_path=${schema}` });
  try {
    await pool.query(`CREATE SCHEMA ${schema}`);

    const executed = await runMigrations(pool, await readMigrations());
    assert.deepEqual(executed, ["001_create_products", "002_categories"]);
    assert.deepEqual(await runMigrations(pool, await readMigrations()), []);

    const store = new PostgresProductStore(pool);
    await store.ensureSeeded();
    const seeded = await store.list();
    assert.equal(seeded.length, 5);
    assert.ok(seeded.every((product) => product.sample && product.priceCop === null));
    assert.deepEqual(seeded.map((product) => product.slug), [
      "rosario-de-muestra",
      "medalla-de-muestra",
      "pulsera-de-muestra",
      "collar-de-muestra",
      "aretes-de-muestra",
    ]);
    assert.ok(seeded.every((product) => product.category.length > 0 && product.categoryId.length > 0));

    const categories = await store.listCategories();
    assert.deepEqual(categories.map((category) => category.name), ["Devocionales", "Collares", "Pulseras", "Aretes"]);
    assert.deepEqual((await store.listCategories({ activeOnly: true })).map((category) => category.name), categories.map((category) => category.name));
    const devocionales = categories.find((category) => category.name === "Devocionales");
    assert.ok(devocionales);

    const found = await store.findBySlug("rosario-de-muestra");
    assert.ok(found);
    assert.deepEqual(found.colors, ["Azul", "Dorado"]);
    assert.equal(found.category, "Devocionales");
    assert.equal(found.categorySlug, "devocionales");
    assert.equal(await store.findBySlug("no-existe"), undefined);

    const created = createProduct({
      name: "Pulsera de plata",
      description: "Pieza de prueba.",
      categoryId: devocionales.id,
      imageUrl: null,
      colors: ["Plata"],
      priceCop: 45000,
      featured: false,
      active: true,
      sample: false,
    }, seeded);
    const stored = await store.create(created);
    assert.equal(stored.slug, "pulsera-de-plata");
    assert.equal(stored.priceCop, 45000);
    assert.deepEqual(stored.colors, ["Plata"]);
    assert.equal(stored.category, "Devocionales");
    assert.equal(stored.categoryId, devocionales.id);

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
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await pool.end();
  }
});
