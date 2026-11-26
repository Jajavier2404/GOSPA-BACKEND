import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export interface Product {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  imageUrl: string | null;
  colors: string[];
  priceCop: number | null;
  featured: boolean;
  active: boolean;
  sample: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductInput {
  name: string;
  description: string;
  category: string;
  imageUrl: string | null;
  colors: string[];
  priceCop: number | null;
  featured: boolean;
  active: boolean;
  sample: boolean;
}

export interface ProductStore {
  list(): Promise<Product[]>;
  findBySlug(slug: string): Promise<Product | undefined>;
  create(product: Product): Promise<void>;
  replace(id: string, product: Product): Promise<boolean>;
}

export class DuplicateProductSlugError extends Error {
  constructor() {
    super("A product with this name already exists.");
    this.name = "DuplicateProductSlugError";
  }
}

export function createSampleProducts(): Product[] {
  const now = new Date().toISOString();
  const samples: Array<[string, string, string, string[]]> = [
    ["rosario-de-muestra", "Rosario de muestra", "Devocionales", ["Azul", "Dorado"]],
    ["medalla-de-muestra", "Medalla de muestra", "Devocionales", ["Dorado", "Plateado"]],
    ["pulsera-de-muestra", "Pulsera de muestra", "Pulseras", ["Azul", "Perla"]],
    ["collar-de-muestra", "Collar de muestra", "Collares", ["Dorado", "Perla"]],
    ["aretes-de-muestra", "Aretes de muestra", "Aretes", ["Dorado", "Azul"]],
  ];
  return samples.map(([slug, name, category, colors], index) => ({
    id: `sample-${index + 1}`,
    slug,
    name,
    description: "Producto ilustrativo del catálogo inicial. Confirmar detalles con el negocio.",
    category,
    imageUrl: null,
    colors,
    priceCop: null,
    featured: index === 0,
    active: true,
    sample: true,
    createdAt: now,
    updatedAt: now,
  }));
}

export function validateProductInput(value: unknown): ProductInput | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const candidate = value as Record<string, unknown>;
  const { name, description, category, imageUrl, colors, priceCop } = candidate;
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 80) return undefined;
  if (typeof description !== "string" || description.trim().length < 4 || description.trim().length > 500) return undefined;
  if (typeof category !== "string" || category.trim().length < 2 || category.trim().length > 40) return undefined;
  if (!Array.isArray(colors) || colors.length < 1 || colors.length > 8) return undefined;
  if (!colors.every((color) => typeof color === "string" && color.trim().length > 0 && color.trim().length <= 40)) {
    return undefined;
  }
  if (imageUrl !== null && (typeof imageUrl !== "string" || !isHttpsUrl(imageUrl))) return undefined;
  if (priceCop !== null && (!Number.isSafeInteger(priceCop) || (priceCop as number) < 0)) return undefined;
  if (candidate.featured !== undefined && typeof candidate.featured !== "boolean") return undefined;
  if (candidate.active !== undefined && typeof candidate.active !== "boolean") return undefined;
  if (candidate.sample !== undefined && typeof candidate.sample !== "boolean") return undefined;
  return {
    name: name.trim(),
    description: description.trim(),
    category: category.trim(),
    imageUrl: imageUrl === null ? null : (imageUrl as string).trim(),
    colors: colors.map((color) => (color as string).trim()),
    priceCop: priceCop === null ? null : priceCop as number,
    featured: candidate.featured === true,
    active: candidate.active !== false,
    sample: candidate.sample === true,
  };
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function createProduct(input: ProductInput, existing: Product[] = [], previous?: Product): Product {
  const baseSlug = slugify(input.name) || "producto";
  const slug = previous?.name === input.name
    ? previous.slug
    : uniqueSlug(baseSlug, existing, previous?.id);
  const now = new Date().toISOString();
  return {
    id: previous?.id ?? randomUUID(),
    slug,
    ...input,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
}

function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function uniqueSlug(base: string, products: Product[], currentId?: string): string {
  const used = new Set(products.filter((product) => product.id !== currentId).map((product) => product.slug));
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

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
