import type { ProductStore } from "./product-store.ts";
import { JsonProductStore } from "./json-product-store.ts";

export interface CatalogOptions {
  dataFile: string;
}

export interface OpenedCatalog {
  store: ProductStore;
  engine: "json";
  close(): Promise<void>;
}

export async function openCatalog(options: CatalogOptions): Promise<OpenedCatalog> {
  const store = await JsonProductStore.open(options.dataFile);
  return { store, engine: "json", close: async () => undefined };
}
