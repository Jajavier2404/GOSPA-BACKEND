import type { Product } from "./product.ts";

/**
 * Persistence port for the catalog. The HTTP layer only knows this contract,
 * so the storage engine (a JSON file or Postgres) stays a deployment detail.
 */
export interface ProductStore {
  list(): Promise<Product[]>;
  findBySlug(slug: string): Promise<Product | undefined>;
  create(product: Product): Promise<void>;
  replace(id: string, product: Product): Promise<boolean>;
}
