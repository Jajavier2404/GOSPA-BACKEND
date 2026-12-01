import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createProduct,
  createSampleProducts,
  DuplicateProductSlugError,
  validateProductInput,
} from "../src/catalog/product.ts";
import { JsonProductStore } from "../src/catalog/json-product-store.ts";

test("first local store start seeds exactly five clearly marked sample products", async () => {
  const directory = await mkdtemp(join(tmpdir(), "gospa-products-"));
  try {
    const store = await JsonProductStore.open(join(directory, "products.json"));
    const products = await store.list();
    assert.equal(products.length, 5);
    assert.ok(products.every((product) => product.sample));
    assert.ok(products.every((product) => product.priceCop === null));
    assert.ok(products.filter((product) => product.category === "Devocionales").length >= 2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("product updates survive reopening the JSON store and deactivation does not erase the record", async () => {
  const directory = await mkdtemp(join(tmpdir(), "gospa-products-"));
  const filePath = join(directory, "products.json");
  try {
    const store = await JsonProductStore.open(filePath);
    const previous = await store.findBySlug("rosario-de-muestra");
    assert.ok(previous);
    const input = validateProductInput({
      name: previous.name,
      description: previous.description,
      category: previous.category,
      imageUrl: null,
      colors: ["Azul", "Dorado"],
      priceCop: null,
      featured: false,
      active: false,
      sample: true,
    });
    assert.ok(input);
    const updated = createProduct(input, await store.list(), previous);
    assert.equal(await store.replace(previous.id, updated), true);

    const reopened = await JsonProductStore.open(filePath);
    const saved = await reopened.findBySlug(previous.slug);
    assert.equal(saved?.active, false);
    assert.equal(saved?.id, previous.id);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("input validation rejects unsafe image protocols and malformed color options", () => {
  const valid = {
    name: "Medalla",
    description: "Pieza ilustrativa.",
    category: "Devocional",
    imageUrl: null,
    colors: ["Azul"],
    priceCop: null,
  };
  assert.ok(validateProductInput(valid));
  assert.equal(validateProductInput({ ...valid, imageUrl: "http://example.com/image.jpg" }), undefined);
  assert.equal(validateProductInput({ ...valid, colors: [] }), undefined);
  assert.equal(validateProductInput({ ...valid, priceCop: -100 }), undefined);
});

test("simultaneous file-store creates preserve both writes and reject duplicate slugs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "gospa-products-"));
  try {
    const store = await JsonProductStore.open(join(directory, "products.json"));
    const samples = createSampleProducts();
    const first = createProduct({
      name: "Pieza nueva",
      description: "Artículo de muestra.",
      category: "Collares",
      imageUrl: null,
      colors: ["Azul"],
      priceCop: null,
      featured: false,
      active: true,
      sample: false,
    }, samples);
    const duplicate = { ...first, id: "another-id" };
    const outcomes = await Promise.allSettled([store.create(first), store.create(duplicate)]);
    assert.equal(outcomes.filter(({ status }) => status === "fulfilled").length, 1);
    const rejected = outcomes.find(({ status }) => status === "rejected");
    assert.ok(rejected && rejected.status === "rejected");
    assert.ok(rejected.reason instanceof DuplicateProductSlugError);
    assert.equal((await store.list()).filter(({ slug }) => slug === first.slug).length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
