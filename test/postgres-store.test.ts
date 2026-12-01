import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Pool } from "pg";
import { createProduct, DuplicateProductSlugError, type Product } from "../src/catalog/product.ts";
import { readMigrations, runMigrations } from "../src/catalog/postgres/migrations.ts";
import { PostgresProductStore } from "../src/catalog/postgres-product-store.ts";

const connectionString = process.env.POSTGRES_TEST_DATABASE_URL?.trim();

test("the postgres catalog applies migrations and round-trips products", { skip: connectionString ? false : "POSTGRES_TEST_DATABASE_URL is not configured" }, async () => {
  const schema = `gospa_test_${randomUUID().replace(/-/g, "")}`;
  const pool = new Pool({ connectionString: connectionString as string, options: `-c search_path=${schema}` });
  try {
    await pool.query(`CREATE SCHEMA ${schema}`);

    const executed = await runMigrations(pool, await readMigrations());
    assert.deepEqual(executed, ["001_create_products"]);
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

    const found = await store.findBySlug("rosario-de-muestra");
    assert.ok(found);
    assert.deepEqual(found.colors, ["Azul", "Dorado"]);
    assert.equal(await store.findBySlug("no-existe"), undefined);

    const created = createProduct({
      name: "Pulsera de plata",
      description: "Pieza de prueba.",
      category: "Pulseras",
      imageUrl: null,
      colors: ["Plata"],
      priceCop: 45000,
      featured: false,
      active: true,
      sample: false,
    }, seeded);
    await store.create(created);
    const stored = await store.findBySlug("pulsera-de-plata");
    assert.ok(stored);
    assert.equal(stored.priceCop, 45000);
    assert.deepEqual(stored.colors, ["Plata"]);
    assert.equal(stored.id, created.id);

    await assert.rejects(
      () => store.create({ ...created, id: "another-id" }),
      DuplicateProductSlugError,
    );

    const deactivated: Product = { ...created, active: false, updatedAt: new Date().toISOString() };
    assert.equal(await store.replace(created.id, deactivated), true);
    assert.equal((await store.findBySlug("pulsera-de-plata"))?.active, false);
    assert.equal(await store.replace("missing-id", deactivated), false);

    await store.ensureSeeded();
    assert.equal((await store.list()).length, 6);
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await pool.end();
  }
});
