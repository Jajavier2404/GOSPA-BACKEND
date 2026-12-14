import { randomUUID } from "node:crypto";

export interface Product {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  categoryId: string;
  categorySlug: string;
  imageUrl: string | null;
  images: ProductImage[];
  colors: string[];
  colorHexes?: string[];
  priceCop: number | null;
  featured: boolean;
  active: boolean;
  sample: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductImage {
  url: string;
  isPrimary: boolean;
}

export interface ProductInput {
  name: string;
  description: string;
  categoryId: string;
  imageUrl: string | null;
  images?: ProductImage[];
  colors: string[];
  colorHexes?: string[];
  priceCop: number | null;
  featured: boolean;
  active: boolean;
  sample: boolean;
}

export interface Category {
  id: string;
  slug: string;
  name: string;
  position: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryInput {
  name: string;
  position: number;
  active: boolean;
}

export class DuplicateProductSlugError extends Error {
  constructor() {
    super("A product with this name already exists.");
    this.name = "DuplicateProductSlugError";
  }
}

export class DuplicateCategorySlugError extends Error {
  constructor() {
    super("A category with this name already exists.");
    this.name = "DuplicateCategorySlugError";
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
    categoryId: "",
    categorySlug: slugify(category),
    imageUrl: null,
    images: [],
    colors,
    colorHexes: [],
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
  const { name, description, categoryId, imageUrl, colors, priceCop } = candidate;
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 80) return undefined;
  if (typeof description !== "string" || description.trim().length < 4 || description.trim().length > 500) return undefined;
  if (typeof categoryId !== "string" || categoryId.trim().length === 0 || categoryId.length > 80) return undefined;
  if (!Array.isArray(colors) || colors.length < 1 || colors.length > 8) return undefined;
  if (!colors.every((color) => typeof color === "string" && color.trim().length > 0 && color.trim().length <= 40)) {
    return undefined;
  }
  const normalizedColors = colors.map((color) => (color as string).trim());
  let colorHexes: string[] = [];
  if (candidate.colorHexes !== undefined) {
    if (
      !Array.isArray(candidate.colorHexes)
      || candidate.colorHexes.length !== normalizedColors.length
      || !candidate.colorHexes.every((hex) => typeof hex === "string" && /^#[\da-f]{6}$/i.test(hex))
    ) return undefined;
    colorHexes = candidate.colorHexes.map((hex) => (hex as string).toUpperCase());
  }
  if (imageUrl !== null && (typeof imageUrl !== "string" || !isAcceptedImageReference(imageUrl))) return undefined;
  let images: ProductImage[];
  if (candidate.images === undefined) {
    images = imageUrl === null ? [] : [{ url: (imageUrl as string).trim(), isPrimary: true }];
  } else {
    if (!Array.isArray(candidate.images) || candidate.images.length > 5) return undefined;
    images = [];
    for (const image of candidate.images) {
      if (!image || typeof image !== "object" || Array.isArray(image)) return undefined;
      const candidateImage = image as Record<string, unknown>;
      if (typeof candidateImage.url !== "string" || !isAcceptedImageReference(candidateImage.url)) return undefined;
      if (typeof candidateImage.isPrimary !== "boolean") return undefined;
      images.push({ url: candidateImage.url.trim(), isPrimary: candidateImage.isPrimary });
    }
    const primaryCount = images.filter((image) => image.isPrimary).length;
    if (images.length > 0 && primaryCount !== 1) return undefined;
    if (images.length === 0 && imageUrl !== null) return undefined;
  }
  if (priceCop !== null && (!Number.isSafeInteger(priceCop) || (priceCop as number) < 0)) return undefined;
  if (candidate.featured !== undefined && typeof candidate.featured !== "boolean") return undefined;
  if (candidate.active !== undefined && typeof candidate.active !== "boolean") return undefined;
  if (candidate.sample !== undefined && typeof candidate.sample !== "boolean") return undefined;
  return {
    name: name.trim(),
    description: description.trim(),
    categoryId: categoryId.trim(),
    imageUrl: images.find((image) => image.isPrimary)?.url ?? null,
    images,
    colors: normalizedColors,
    colorHexes,
    priceCop: priceCop === null ? null : priceCop as number,
    featured: candidate.featured === true,
    active: candidate.active !== false,
    sample: candidate.sample === true,
  };
}

export function validateCategoryInput(value: unknown): CategoryInput | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const candidate = value as Record<string, unknown>;
  const { name, position, active } = candidate;
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 40) return undefined;
  const parsedPosition = typeof position === "number" ? position : 0;
  if (!Number.isInteger(parsedPosition) || parsedPosition < 0 || parsedPosition > 999) return undefined;
  if (active !== undefined && typeof active !== "boolean") return undefined;
  return {
    name: name.trim(),
    position: parsedPosition,
    active: active !== false,
  };
}

export function createProduct(input: ProductInput, existing: Product[] = [], previous?: Product): Product {
  const baseSlug = slugify(input.name) || "producto";
  const slug = previous?.name === input.name
    ? previous.slug
    : uniqueSlug(baseSlug, existing, previous?.id);
  const now = new Date().toISOString();
  const images = input.images ?? (input.imageUrl ? [{ url: input.imageUrl, isPrimary: true }] : []);
  return {
    id: previous?.id ?? randomUUID(),
    slug,
    ...input,
    colorHexes: input.colorHexes ?? [],
    imageUrl: images.find((image) => image.isPrimary)?.url ?? null,
    images,
    category: previous?.category ?? "",
    categorySlug: previous?.categorySlug ?? "",
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
}

export function createCategory(input: CategoryInput, existing: Category[] = [], previous?: Category): Category {
  const baseSlug = slugify(input.name) || "categoria";
  const slug = previous?.name === input.name
    ? previous.slug
    : uniqueCategorySlug(baseSlug, existing, previous?.id);
  const now = new Date().toISOString();
  return {
    id: previous?.id ?? randomUUID(),
    slug,
    ...input,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
}

export function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function uniqueSlug(base: string, products: Product[], currentId?: string): string {
  const used = new Set(products.filter((product) => product.id !== currentId).map((product) => product.slug));
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

export function uniqueCategorySlug(base: string, categories: Category[], currentId?: string): string {
  const used = new Set(categories.filter((category) => category.id !== currentId).map((category) => category.slug));
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * A picture is either an address on the internet or the key of a file in the
 * private storage bucket, which the API serves.
 */
function isAcceptedImageReference(value: string): boolean {
  return isHttpsUrl(value) || /^b2:catalog\/[A-Za-z0-9._-]+$/.test(value);
}
