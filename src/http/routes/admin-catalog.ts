import { Router } from "express";
import { createProduct, DuplicateProductSlugError, validateProductInput } from "../../catalog/product.ts";
import type { ProductStore } from "../../catalog/product-store.ts";
import { requireAdmin, requireTrustedOrigin } from "../middleware.ts";
import type { AdminSessionStore } from "../admin-session.ts";

export function createAdminCatalogRouter(options: {
  store: ProductStore;
  sessions: AdminSessionStore;
  allowedOrigins: string[];
}): Router {
  const { store, sessions, allowedOrigins } = options;
  const router = Router();
  const trustedOrigin = requireTrustedOrigin(allowedOrigins);
  const adminOnly = requireAdmin(sessions);

  router.get("/api/admin/products", adminOnly, async (_request, response, next) => {
    try {
      response.json(await store.list());
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/admin/products", trustedOrigin, adminOnly, async (request, response, next) => {
    try {
      const input = validateProductInput(request.body);
      if (!input) {
        response.status(400).json({ error: "Product details are invalid." });
        return;
      }
      const product = createProduct(input, await store.list());
      await store.create(product);
      response.status(201).json(product);
    } catch (error) {
      if (error instanceof DuplicateProductSlugError) {
        response.status(409).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  router.put("/api/admin/products/:id", trustedOrigin, adminOnly, async (request, response, next) => {
    try {
      const input = validateProductInput(request.body);
      if (!input) {
        response.status(400).json({ error: "Product details are invalid." });
        return;
      }
      const products = await store.list();
      const previous = products.find((product) => product.id === request.params.id);
      if (!previous) {
        response.status(404).json({ error: "Product not found." });
        return;
      }
      const product = createProduct(input, products, previous);
      await store.replace(previous.id, product);
      response.json(product);
    } catch (error) {
      if (error instanceof DuplicateProductSlugError) {
        response.status(409).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  return router;
}
