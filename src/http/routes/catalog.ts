import { Router } from "express";
import type { ProductStore } from "../../catalog/product-store.ts";

export function createCatalogRouter(store: ProductStore): Router {
  const router = Router();

  router.get("/api/products", async (_request, response, next) => {
    try {
      response.json((await store.list()).filter((product) => product.active));
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/products/:slug", async (request, response, next) => {
    try {
      const product = await store.findBySlug(request.params.slug);
      if (!product?.active) {
        response.status(404).json({ error: "Product not found." });
        return;
      }
      response.json(product);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
