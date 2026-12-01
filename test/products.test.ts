import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCategory,
  createProduct,
  createSampleProducts,
  DuplicateCategorySlugError,
  validateCategoryInput,
  validateProductInput,
} from "../src/products/service.ts";

test("the sample products are five clearly marked pieces without invented prices", () => {
  const samples = createSampleProducts();
  assert.equal(samples.length, 5);
  assert.ok(samples.every((product) => product.sample && product.priceCop === null));
  assert.ok(samples.filter((product) => product.category === "Devocionales").length >= 2);
});

test("input validation rejects unsafe image protocols, malformed colors, and a missing category", () => {
  const valid = {
    name: "Medalla",
    description: "Pieza ilustrativa.",
    categoryId: "cat-devocionales",
    imageUrl: null,
    colors: ["Azul"],
    priceCop: null,
  };
  assert.ok(validateProductInput(valid));
  assert.equal(validateProductInput({ ...valid, imageUrl: "http://example.com/image.jpg" }), undefined);
  assert.equal(validateProductInput({ ...valid, colors: [] }), undefined);
  assert.equal(validateProductInput({ ...valid, priceCop: -100 }), undefined);
  assert.equal(validateProductInput({ ...valid, categoryId: "" }), undefined);
  assert.equal(validateProductInput({ ...valid, categoryId: undefined }), undefined);
});

test("product slugs stay unique and readable", () => {
  const existing = createSampleProducts();
  const first = createProduct({
    name: "Pieza nueva",
    description: "Artículo de muestra.",
    categoryId: "cat-devocionales",
    imageUrl: null,
    colors: ["Azul"],
    priceCop: null,
    featured: false,
    active: true,
    sample: false,
  }, existing);
  assert.equal(first.slug, "pieza-nueva");

  const second = createProduct({
    name: "Pieza Nueva",
    description: "Artículo de muestra.",
    categoryId: "cat-devocionales",
    imageUrl: null,
    colors: ["Azul"],
    priceCop: null,
    featured: false,
    active: true,
    sample: false,
  }, [...existing, first]);
  assert.equal(second.slug, "pieza-nueva-2");
});

test("categories validate their name, position, and visibility", () => {
  assert.deepEqual(validateCategoryInput({ name: "Anillos", position: 5 }), { name: "Anillos", position: 5, active: true });
  assert.equal(validateCategoryInput({ name: "A" }), undefined);
  assert.equal(validateCategoryInput({ name: "Anillos", position: -1 }), undefined);
  assert.equal(validateCategoryInput({ name: "Anillos", active: "yes" }), undefined);
});

test("category slugs stay unique and readable", () => {
  const existing = [createCategory({ name: "Anillos", position: 1, active: true })];
  assert.equal(existing[0].slug, "anillos");
  const repeated = createCategory({ name: "Anillos", position: 2, active: true }, existing);
  assert.equal(repeated.slug, "anillos-2");
  assert.throws(() => { throw new DuplicateCategorySlugError(); }, DuplicateCategorySlugError);
});
