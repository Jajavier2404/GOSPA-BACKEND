import { Router } from "express";
import type { AdminSessionStore } from "../auth/service.ts";
import { requireAdmin, requireTrustedOrigin } from "../middleware.ts";
import {
  createCategory,
  createProduct,
  DuplicateCategorySlugError,
  DuplicateProductSlugError,
  validateCategoryInput,
  validateProductInput,
} from "./service.ts";
import type { ProductStore } from "./store.ts";

/**
 * The catalog endpoints: the categories and the products, both in their
 * public and administrator versions.
 */
export function createProductRoutes(options: {
  store: ProductStore;
  sessions: AdminSessionStore;
  allowedOrigins: string[];
}): Router {
  const { store, sessions, allowedOrigins } = options;
  const router = Router();
  const trustedOrigin = requireTrustedOrigin(allowedOrigins);
  const adminOnly = requireAdmin(sessions);

  // Public
  router.get("/api/categories", async (_request, response, next) => {
    try {
      response.json(await store.listCategories({ activeOnly: true }));
    } catch (error) {
      next(error);
    }
  });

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

  // Administrator: categories
  router.get("/api/admin/categories", adminOnly, async (_request, response, next) => {
    try {
      response.json(await store.listCategories());
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/admin/categories", trustedOrigin, adminOnly, async (request, response, next) => {
    try {
      const input = validateCategoryInput(request.body);
      if (!input) {
        response.status(400).json({ error: "Category details are invalid." });
        return;
      }
      const category = createCategory(input, await store.listCategories());
      response.status(201).json(await store.createCategory(category));
    } catch (error) {
      if (error instanceof DuplicateCategorySlugError) {
        response.status(409).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  router.put("/api/admin/categories/:id", trustedOrigin, adminOnly, async (request, response, next) => {
    try {
      const input = validateCategoryInput(request.body);
      if (!input) {
        response.status(400).json({ error: "Category details are invalid." });
        return;
      }
      const categories = await store.listCategories();
      const previous = categories.find((category) => category.id === request.params.id);
      if (!previous) {
        response.status(404).json({ error: "Category not found." });
        return;
      }
      const category = createCategory(input, categories, previous);
      const saved = await store.replaceCategory(previous.id, category);
      if (!saved) {
        response.status(404).json({ error: "Category not found." });
        return;
      }
      response.json(saved);
    } catch (error) {
      if (error instanceof DuplicateCategorySlugError) {
        response.status(409).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  // Administrator: products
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
      const category = await store.findCategoryById(input.categoryId);
      if (!category) {
        response.status(400).json({ error: "Choose one of the registered categories." });
        return;
      }
      const product = createProduct(input, await store.list());
      response.status(201).json(await store.create(product));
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
      const category = await store.findCategoryById(input.categoryId);
      if (!category) {
        response.status(400).json({ error: "Choose one of the registered categories." });
        return;
      }
      const products = await store.list();
      const previous = products.find((product) => product.id === request.params.id);
      if (!previous) {
        response.status(404).json({ error: "Product not found." });
        return;
      }
      const product = createProduct(input, products, previous);
      const saved = await store.replace(previous.id, product);
      if (!saved) {
        response.status(404).json({ error: "Product not found." });
        return;
      }
      response.json(saved);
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
