import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DuplicateProductSlugError, createSampleProducts, type Product } from "./product.ts";
import type { ProductStore } from "./product-store.ts";

/**
 * File-backed catalog used for local runs without a database. It keeps the
 * whole catalog in memory and serializes writes through a promise queue.
 */
export class JsonProductStore implements ProductStore {
  private queue: Promise<void> = Promise.resolve();
  private readonly filePath: string;
  private products: Product[];

  private constructor(filePath: string, products: Product[]) {
    this.filePath = filePath;
    this.products = products;
  }

  static async open(filePath: string): Promise<JsonProductStore> {
    const resolvedPath = resolve(filePath);
    await mkdir(dirname(resolvedPath), { recursive: true });
    let products: Product[];
    try {
      products = JSON.parse(await readFile(resolvedPath, "utf8")) as Product[];
      if (!Array.isArray(products)) throw new Error("Product data must be an array.");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      products = createSampleProducts();
      await atomicWrite(resolvedPath, products);
    }
    return new JsonProductStore(resolvedPath, products);
  }

  async list(): Promise<Product[]> {
    await this.queue;
    return structuredClone(this.products);
  }

  async findBySlug(slug: string): Promise<Product | undefined> {
    await this.queue;
    const product = this.products.find((product) => product.slug === slug);
    return product ? structuredClone(product) : undefined;
  }

  async create(product: Product): Promise<void> {
    await this.mutate((products) => {
      if (products.some((existing) => existing.slug === product.slug)) throw new DuplicateProductSlugError();
      return [...products, product];
    });
  }

  async replace(id: string, product: Product): Promise<boolean> {
    let replaced = false;
    await this.mutate((products) => {
      if (products.some((existing) => existing.id !== id && existing.slug === product.slug)) {
        throw new DuplicateProductSlugError();
      }
      return products.map((existing) => {
        if (existing.id !== id) return existing;
        replaced = true;
        return product;
      });
    });
    return replaced;
  }

  private async mutate(change: (products: Product[]) => Product[]): Promise<void> {
    const operation = this.queue.then(async () => {
      const next = change(this.products);
      await atomicWrite(this.filePath, next);
      this.products = next;
    });
    this.queue = operation.catch(() => undefined);
    await operation;
  }
}

async function atomicWrite(filePath: string, products: Product[]): Promise<void> {
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(products, null, 2)}\n`, { flag: "wx" });
  await rename(temporaryPath, filePath);
}
