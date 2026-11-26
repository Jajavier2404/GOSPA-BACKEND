import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer, type Server } from "node:http";
import { createApp } from "../src/app.ts";
import { createPasswordHash } from "../src/security.ts";
import type { Product, ProductStore } from "../src/products.ts";

const allowedOrigin = "http://localhost:5173";
const activeProduct: Product = {
  id: "sample-01",
  slug: "rosario-de-muestra",
  name: "Rosario de muestra",
  description: "Producto ilustrativo.",
  category: "Devocional",
  imageUrl: null,
  colors: ["Azul"],
  priceCop: null,
  featured: true,
  active: true,
  sample: true,
  createdAt: "2026-11-26T00:00:00.000Z",
  updatedAt: "2026-11-26T00:00:00.000Z",
};

class MemoryProductStore implements ProductStore {
  products = [activeProduct, { ...activeProduct, id: "inactive", slug: "inactivo", active: false }];

  async list(): Promise<Product[]> {
    return structuredClone(this.products);
  }

  async findBySlug(slug: string): Promise<Product | undefined> {
    return this.products.find((product) => product.slug === slug);
  }

  async create(product: Product): Promise<void> {
    this.products.push(structuredClone(product));
  }

  async replace(id: string, product: Product): Promise<boolean> {
    const index = this.products.findIndex((existing) => existing.id === id);
    if (index === -1) return false;
    this.products[index] = structuredClone(product);
    return true;
  }
}

let server: Server;
let baseUrl: string;
let store: MemoryProductStore;

before(async () => {
  store = new MemoryProductStore();
  const app = createApp({
    store,
    config: {
      adminUsername: "admin",
      adminPasswordHash: createPasswordHash("test-only-strong-password"),
      sessionSecret: "test-only-session-secret-with-at-least-32-characters",
      allowedOrigins: [allowedOrigin],
      secureCookies: false,
    },
  });
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server.listening) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("public product endpoints expose active catalog only", async () => {
  const listResponse = await fetch(`${baseUrl}/api/products`);
  assert.equal(listResponse.status, 200);
  const listed = await listResponse.json() as Product[];
  assert.deepEqual(listed.map(({ slug }) => slug), ["rosario-de-muestra"]);

  const detailResponse = await fetch(`${baseUrl}/api/products/rosario-de-muestra`);
  assert.equal(detailResponse.status, 200);
  assert.equal((await detailResponse.json() as Product).colors[0], "Azul");

  const inactiveResponse = await fetch(`${baseUrl}/api/products/inactivo`);
  assert.equal(inactiveResponse.status, 404);
});

test("admin login, origin check, sessions, and product CRUD enforce server-side access", async () => {
  const blockedCreate = await fetch(`${baseUrl}/api/admin/products`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: allowedOrigin },
    body: JSON.stringify({ name: "Unauthorized" }),
  });
  assert.equal(blockedCreate.status, 401);

  const wrongOrigin = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://attacker.example" },
    body: JSON.stringify({ username: "admin", password: "test-only-strong-password" }),
  });
  assert.equal(wrongOrigin.status, 403);

  const invalidLogin = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: allowedOrigin },
    body: JSON.stringify({ username: "admin", password: "wrong-password" }),
  });
  assert.equal(invalidLogin.status, 401);
  assert.equal(invalidLogin.headers.get("set-cookie"), null);

  const login = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: allowedOrigin },
    body: JSON.stringify({ username: "admin", password: "test-only-strong-password" }),
  });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get("set-cookie");
  assert.ok(setCookie);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  assert.match(setCookie, /Path=\/api\/admin/i);
  const cookie = setCookie.split(";")[0];

  const session = await fetch(`${baseUrl}/api/admin/session`, { headers: { cookie } });
  assert.equal(session.status, 200);

  const createdResponse = await fetch(`${baseUrl}/api/admin/products`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: allowedOrigin, cookie },
    body: JSON.stringify({
      name: "Medalla de muestra",
      description: "Pieza ilustrativa.",
      category: "Devocional",
      colors: ["Azul", "Dorado"],
      priceCop: null,
      imageUrl: null,
      featured: false,
      active: true,
    }),
  });
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json() as Product;
  assert.equal(created.name, "Medalla de muestra");
  assert.match(created.slug, /^medalla-de-muestra/);

  const invalidProduct = await fetch(`${baseUrl}/api/admin/products`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: allowedOrigin, cookie },
    body: JSON.stringify({ name: "", colors: ["Azul"] }),
  });
  assert.equal(invalidProduct.status, 400);

  const duplicateRequests = await Promise.all([1, 2].map(() => fetch(`${baseUrl}/api/admin/products`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: allowedOrigin, cookie },
    body: JSON.stringify({
      name: "Collar único",
      description: "Pieza ilustrativa.",
      category: "Collares",
      colors: ["Azul"],
      priceCop: null,
      imageUrl: null,
      featured: false,
      active: true,
    }),
  })));
  assert.deepEqual(duplicateRequests.map(({ status }) => status), [201, 201]);
  const duplicateProducts = await Promise.all(duplicateRequests.map((response) => response.json() as Promise<Product>));
  assert.equal(new Set(duplicateProducts.map(({ slug }) => slug)).size, 2);

  const deactivatedResponse = await fetch(`${baseUrl}/api/admin/products/${created.id}`, {
    method: "PUT",
    headers: { "content-type": "application/json", origin: allowedOrigin, cookie },
    body: JSON.stringify({
      name: created.name,
      description: created.description,
      category: created.category,
      colors: created.colors,
      priceCop: created.priceCop,
      imageUrl: created.imageUrl,
      featured: created.featured,
      active: false,
    }),
  });
  assert.equal(deactivatedResponse.status, 200);
  assert.equal((await store.findBySlug(created.slug))?.active, false);
  assert.equal((await (await fetch(`${baseUrl}/api/products/${created.slug}`)).json() as { error: string }).error, "Product not found.");

  const logout = await fetch(`${baseUrl}/api/admin/logout`, {
    method: "POST",
    headers: { origin: allowedOrigin, cookie },
  });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get("set-cookie") ?? "", /Max-Age=0/i);
  const revokedSession = await fetch(`${baseUrl}/api/admin/session`, { headers: { cookie } });
  assert.equal(revokedSession.status, 401);
});

test("repeated failed logins are rate limited", async () => {
  let finalResponse: Response | undefined;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    finalResponse = await fetch(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: allowedOrigin },
      body: JSON.stringify({ username: "admin", password: "wrong-password" }),
    });
  }
  assert.equal(finalResponse?.status, 429);
});
