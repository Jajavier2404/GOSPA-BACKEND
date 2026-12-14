import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer, type Server } from "node:http";
import { createApp } from "../src/app.ts";
import { createPasswordHash } from "../src/security.ts";
import type { Category, Product } from "../src/products/service.ts";
import type { ProductStore } from "../src/products/store.ts";

const allowedOrigin = "http://localhost:5173";
const activeProduct: Product = {
  id: "sample-01",
  slug: "rosario-de-muestra",
  name: "Rosario de muestra",
  description: "Producto ilustrativo.",
  category: "Devocional",
  categoryId: "cat-devocional",
  categorySlug: "devocional",
  imageUrl: null,
  images: [],
  colors: ["Azul"],
  priceCop: null,
  featured: true,
  active: true,
  sample: true,
  createdAt: "2026-11-26T00:00:00.000Z",
  updatedAt: "2026-11-26T00:00:00.000Z",
};

const devotionalCategory: Category = {
  id: "cat-devocional",
  slug: "devocional",
  name: "Devocional",
  position: 1,
  active: true,
  createdAt: "2026-11-26T00:00:00.000Z",
  updatedAt: "2026-11-26T00:00:00.000Z",
};

class MemoryProductStore implements ProductStore {
  products = [activeProduct, { ...activeProduct, id: "inactive", slug: "inactivo", active: false }];
  categories = [devotionalCategory];

  async list(): Promise<Product[]> {
    return structuredClone(this.products);
  }

  async findBySlug(slug: string): Promise<Product | undefined> {
    return this.products.find((product) => product.slug === slug);
  }

  async create(product: Product): Promise<Product> {
    this.products.push(structuredClone(product));
    return structuredClone(product);
  }

  async replace(id: string, product: Product): Promise<Product | undefined> {
    const index = this.products.findIndex((existing) => existing.id === id);
    if (index === -1) return undefined;
    this.products[index] = structuredClone(product);
    return structuredClone(product);
  }

  async listCategories(options?: { activeOnly?: boolean }): Promise<Category[]> {
    const categories = structuredClone(this.categories);
    return options?.activeOnly ? categories.filter((category) => category.active) : categories;
  }

  async findCategoryById(id: string): Promise<Category | undefined> {
    return this.categories.find((category) => category.id === id);
  }

  async findCategoryByName(name: string): Promise<Category | undefined> {
    return this.categories.find((category) => category.name.toLowerCase() === name.toLowerCase());
  }

  async createCategory(category: Category): Promise<Category> {
    this.categories.push(structuredClone(category));
    return structuredClone(category);
  }

  async replaceCategory(id: string, category: Category): Promise<Category | undefined> {
    const index = this.categories.findIndex((existing) => existing.id === id);
    if (index === -1) return undefined;
    this.categories[index] = structuredClone(category);
    return structuredClone(category);
  }
}

let server: Server;
let baseUrl: string;
let store: MemoryProductStore;
const storageRequests: Array<{ url: string; init: RequestInit }> = [];
let storageResponse = new Response(null, { status: 200 });
const accountResponse = new Response(JSON.stringify({
  authorizationToken: "test-only-b2-account-token",
  apiInfo: { storageApi: { apiUrl: "https://api005.backblazeb2.com", downloadUrl: "https://f005.backblazeb2.com" } },
}), { status: 200, headers: { "content-type": "application/json" } });
const uploadTargetResponse = new Response(JSON.stringify({
  uploadUrl: "https://pod-000.backblaze.com/b2api/v4/b2_upload_file/20086f2b9bf3393da82c031c/c001_v0000001_t0001",
  authorizationToken: "test-only-b2-upload-token",
}), { status: 200, headers: { "content-type": "application/json" } });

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
      sessionSameSite: "strict",
      imageStorage: {
        keyId: "test-key-id",
        applicationKey: "test-only-storage-secret",
        bucketId: "20086f2b9bf3393da82c031c",
        bucketName: "gospa",
      },
    },
    storageFetch: async (input, init = {}) => {
      storageRequests.push({ url: String(input), init });
      if (String(input).includes("b2_authorize_account")) return accountResponse;
      if (String(input).includes("b2_get_upload_url")) return uploadTargetResponse;
      return storageResponse;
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
      categoryId: "cat-devocional",
      colors: ["Azul", "Dorado"],
      colorHexes: ["#1A4F9B", "#C5A658"],
      priceCop: null,
      imageUrl: "b2:catalog/front.png",
      images: [
        { url: "b2:catalog/front.png", isPrimary: true },
        { url: "https://images.example/detail.jpg", isPrimary: false },
      ],
      featured: false,
      active: true,
    }),
  });
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json() as Product;
  assert.equal(created.name, "Medalla de muestra");
  assert.match(created.slug, /^medalla-de-muestra/);
  assert.equal(created.imageUrl, "b2:catalog/front.png");
  assert.equal(created.images.length, 2);
  assert.deepEqual(created.colorHexes, ["#1A4F9B", "#C5A658"]);
  const publicProduct = await fetch(`${baseUrl}/api/products/${created.slug}`);
  assert.equal(publicProduct.status, 200);
  assert.deepEqual((await publicProduct.json() as Product).colorHexes, ["#1A4F9B", "#C5A658"]);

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
      categoryId: "cat-devocional",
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
      categoryId: created.categoryId,
      colors: created.colors,
      priceCop: created.priceCop,
      imageUrl: created.imageUrl,
      images: created.images,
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

test("the category endpoints are public for the active ones and protected for the administrator", async () => {
  const publicCategories = await fetch(`${baseUrl}/api/categories`);
  assert.equal(publicCategories.status, 200);
  const categories = await publicCategories.json() as Category[];
  assert.deepEqual(categories.map((category) => category.slug), ["devocional"]);

  const blocked = await fetch(`${baseUrl}/api/admin/categories`);
  assert.equal(blocked.status, 401);

  const login = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: allowedOrigin },
    body: JSON.stringify({ username: "admin", password: "test-only-strong-password" }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);

  const createdResponse = await fetch(`${baseUrl}/api/admin/categories`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: allowedOrigin, cookie },
    body: JSON.stringify({ name: "Anillos", position: 5, active: true }),
  });
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json() as Category;
  assert.equal(created.name, "Anillos");
  assert.equal(created.slug, "anillos");

  const renamedResponse = await fetch(`${baseUrl}/api/admin/categories/${created.id}`, {
    method: "PUT",
    headers: { "content-type": "application/json", origin: allowedOrigin, cookie },
    body: JSON.stringify({ name: "Anillos yargolas", position: 5, active: false }),
  });
  assert.equal(renamedResponse.status, 200);
  const renamed = await renamedResponse.json() as Category;
  assert.equal(renamed.name, "Anillos yargolas");
  assert.equal(renamed.active, false);

  const activeAfterHide = await fetch(`${baseUrl}/api/categories`);
  const visible = await activeAfterHide.json() as Category[];
  assert.ok(!visible.some((category) => category.id === created.id));

  const unknownCategory = await fetch(`${baseUrl}/api/admin/products`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: allowedOrigin, cookie },
    body: JSON.stringify({
      name: "Pieza sin categoría",
      description: "Pieza ilustrativa.",
      categoryId: "cat-inexistente",
      colors: ["Azul"],
      priceCop: null,
      imageUrl: null,
      featured: false,
      active: true,
    }),
  });
  assert.equal(unknownCategory.status, 400);
});

test("product image uploads require admin access and send safe image bytes to Backblaze B2", async () => {
  storageRequests.length = 0;
  storageResponse = new Response(null, { status: 200 });
  const unauthenticated = await fetch(`${baseUrl}/api/admin/product-images`, {
    method: "POST",
    headers: { "content-type": "image/png", origin: allowedOrigin },
    body: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
  });
  assert.equal(unauthenticated.status, 401);
  assert.equal(storageRequests.length, 0);

  const wrongOrigin = await fetch(`${baseUrl}/api/admin/product-images`, {
    method: "POST",
    headers: { "content-type": "image/png", origin: "https://attacker.example" },
    body: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
  });
  assert.equal(wrongOrigin.status, 403);
  assert.equal(storageRequests.length, 0);

  const login = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: allowedOrigin },
    body: JSON.stringify({ username: "admin", password: "test-only-strong-password" }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);

  const upload = await fetch(`${baseUrl}/api/admin/product-images`, {
    method: "POST",
    headers: { "content-type": "image/png", origin: allowedOrigin, cookie },
    body: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
  });
  assert.equal(upload.status, 201);
  const result = await upload.json() as { imageUrl: string };
  assert.match(result.imageUrl, /^b2:catalog\/[0-9a-f-]+\.png$/);

  const authorize = storageRequests.find((request) => request.url.includes("b2_authorize_account"));
  assert.ok(authorize);
  const authorizeHeaders = new Headers(authorize.init.headers);
  assert.match(authorizeHeaders.get("authorization") ?? "", /^Basic /);

  const target = storageRequests.find((request) => request.url.includes("b2_get_upload_url"));
  assert.ok(target);
  assert.match(target.url, /^https:\/\/api005\.backblazeb2\.com\/b2api\/v4\/b2_get_upload_url$/);
  assert.equal(new Headers(target.init.headers).get("authorization"), "test-only-b2-account-token");

  const uploadRequest = storageRequests.find((request) => request.url.includes("b2_upload_file/"));
  assert.ok(uploadRequest);
  const headers = new Headers(uploadRequest.init.headers);
  assert.equal(headers.get("authorization"), "test-only-b2-upload-token");
  assert.equal(headers.get("content-type"), "image/png");
  assert.match(headers.get("x-bz-file-name") ?? "", /^catalog%2F[0-9a-f-]+\.png$/);
  assert.match(headers.get("x-bz-content-sha1") ?? "", /^[0-9a-f]{40}$/);
});

test("product image uploads reject unsupported, spoofed, and oversized files", async () => {
  const login = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: allowedOrigin },
    body: JSON.stringify({ username: "admin", password: "test-only-strong-password" }),
  });
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);

  const unsupported = await fetch(`${baseUrl}/api/admin/product-images`, {
    method: "POST",
    headers: { "content-type": "image/svg+xml", origin: allowedOrigin, cookie },
    body: "<svg/>",
  });
  assert.equal(unsupported.status, 415);

  const spoofed = await fetch(`${baseUrl}/api/admin/product-images`, {
    method: "POST",
    headers: { "content-type": "image/png", origin: allowedOrigin, cookie },
    body: "not a PNG",
  });
  assert.equal(spoofed.status, 400);

  const oversized = await fetch(`${baseUrl}/api/admin/product-images`, {
    method: "POST",
    headers: { "content-type": "image/png", origin: allowedOrigin, cookie },
    body: new Uint8Array(5 * 1024 * 1024 + 1),
  });
  assert.equal(oversized.status, 413);
});

test("product image upload reports storage failures without exposing credentials", async () => {
  const login = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: allowedOrigin },
    body: JSON.stringify({ username: "admin", password: "test-only-strong-password" }),
  });
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  storageResponse = new Response("private provider diagnostic", { status: 500 });
  const failed = await fetch(`${baseUrl}/api/admin/product-images`, {
    method: "POST",
    headers: { "content-type": "image/png", origin: allowedOrigin, cookie },
    body: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
  });
  assert.equal(failed.status, 502);
  const error = await failed.text();
  assert.doesNotMatch(error, /test-only-storage-secret|private provider diagnostic/);
});

test("image upload remains optional when Supabase storage is not configured", async () => {
  const localServer = createServer(createApp({
    store: new MemoryProductStore(),
    config: {
      adminUsername: "admin",
      adminPasswordHash: createPasswordHash("test-only-strong-password"),
      sessionSecret: "test-only-session-secret-with-at-least-32-characters",
      allowedOrigins: [allowedOrigin],
      secureCookies: false,
      sessionSameSite: "strict",
    },
  }));
  await new Promise<void>((resolve) => localServer.listen(0, "127.0.0.1", resolve));
  try {
    const address = localServer.address();
    assert.ok(address && typeof address !== "string");
    const localUrl = `http://127.0.0.1:${address.port}`;
    const login = await fetch(`${localUrl}/api/admin/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: allowedOrigin },
      body: JSON.stringify({ username: "admin", password: "test-only-strong-password" }),
    });
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    const upload = await fetch(`${localUrl}/api/admin/product-images`, {
      method: "POST",
      headers: { "content-type": "image/png", origin: allowedOrigin, cookie },
      body: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    });
    assert.equal(upload.status, 503);
    assert.match((await upload.json() as { error: string }).error, /not configured/);
  } finally {
    await new Promise<void>((resolve, reject) => localServer.close((error) => error ? reject(error) : resolve()));
  }
});

test("the session also travels in the authorization header, for the browsers that block the cookies between domains", async () => {
  const login = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: allowedOrigin },
    body: JSON.stringify({ username: "admin", password: "test-only-strong-password" }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json() as { token?: string };
  assert.ok(token);

  const session = await fetch(`${baseUrl}/api/admin/session`, {
    headers: { origin: allowedOrigin, authorization: `Bearer ${token}` },
  });
  assert.equal(session.status, 200);

  const categories = await fetch(`${baseUrl}/api/admin/categories`, {
    headers: { origin: allowedOrigin, authorization: `Bearer ${token}` },
  });
  assert.equal(categories.status, 200);

  const forged = await fetch(`${baseUrl}/api/admin/session`, {
    headers: { origin: allowedOrigin, authorization: "Bearer not-a-session" },
  });
  assert.equal(forged.status, 401);
});

test("the cross-origin answer allows the authorization header", async () => {
  const preflight = await fetch(`${baseUrl}/api/products`, {
    method: "OPTIONS",
    headers: {
      origin: allowedOrigin,
      "access-control-request-method": "GET",
      "access-control-request-headers": "authorization",
    },
  });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /Authorization/i);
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
