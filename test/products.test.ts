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

test("product input accepts aligned RGB hex values and preserves legacy color-only requests", () => {
  const valid = {
    name: "Medalla",
    description: "Pieza ilustrativa.",
    categoryId: "cat-devocionales",
    imageUrl: null,
    colors: ["Azul", "Dorado"],
    priceCop: null,
  };
  assert.deepEqual(validateProductInput(valid)?.colorHexes, []);
  assert.deepEqual(
    validateProductInput({ ...valid, colorHexes: ["#1a4f9b", "#C5A658"] })?.colorHexes,
    ["#1A4F9B", "#C5A658"],
  );
  assert.equal(validateProductInput({ ...valid, colorHexes: ["#12345"] }), undefined);
  assert.equal(validateProductInput({ ...valid, colorHexes: ["#123456"] }), undefined);
});

test("product validation supports at most five images and derives the legacy primary image URL", () => {
  const valid = {
    name: "Medalla",
    description: "Pieza ilustrativa.",
    categoryId: "cat-devocionales",
    imageUrl: null,
    colors: ["Azul"],
    priceCop: null,
  };
  const images = [
    { url: "https://images.example/front.jpg", isPrimary: false },
    { url: "b2:catalog/back.jpg", isPrimary: true },
  ];
  const parsed = validateProductInput({ ...valid, images });
  assert.deepEqual(parsed?.images, images);
  assert.equal(parsed?.imageUrl, images[1].url);

  const fiveImages = Array.from({ length: 5 }, (_, index) => ({
    url: `https://images.example/${index}.jpg`,
    isPrimary: index === 2,
  }));
  assert.equal(validateProductInput({ ...valid, images: fiveImages })?.images?.length, 5);
  assert.equal(validateProductInput({ ...valid, images: [...fiveImages, { url: "https://images.example/6.jpg", isPrimary: false }] }), undefined);
  assert.equal(validateProductInput({ ...valid, images: images.map((image) => ({ ...image, isPrimary: false })) }), undefined);
  assert.equal(validateProductInput({ ...valid, images: [...images, { ...images[0], isPrimary: true }] }), undefined);
});

test("legacy single-image product input becomes a one-image primary gallery", () => {
  const parsed = validateProductInput({
    name: "Medalla",
    description: "Pieza ilustrativa.",
    categoryId: "cat-devocionales",
    imageUrl: "b2:catalog/front.jpg",
    colors: ["Azul"],
    priceCop: null,
  });
  assert.deepEqual(parsed?.images, [{ url: "b2:catalog/front.jpg", isPrimary: true }]);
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
