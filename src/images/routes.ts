import express, { Router } from "express";
import type { AppConfig } from "../config.ts";
import { requireAdmin, requireTrustedOrigin } from "../middleware.ts";
import type { AdminSessionStore } from "../auth/service.ts";
import {
  ImageUploadError,
  MAX_PRODUCT_IMAGE_BYTES,
  PRODUCT_IMAGE_TYPES,
  uploadProductImage,
} from "./storage.ts";

/**
 * The image upload endpoint. It accepts one picture from an authenticated
 * administrator and stores it in the configured bucket.
 */
export function createImageRoutes(options: {
  config: AppConfig;
  sessions: AdminSessionStore;
  storageFetch?: typeof fetch;
}): Router {
  const { config, sessions } = options;
  const storageFetch = options.storageFetch ?? fetch;
  const router = Router();
  const trustedOrigin = requireTrustedOrigin(config.allowedOrigins);
  const adminOnly = requireAdmin(sessions);

  router.post(
    "/api/admin/product-images",
    trustedOrigin,
    adminOnly,
    express.raw({ type: PRODUCT_IMAGE_TYPES, limit: MAX_PRODUCT_IMAGE_BYTES }),
    async (request, response) => {
      const storage = config.imageStorage;
      if (!storage) {
        response.status(503).json({ error: "Image uploads are not configured." });
        return;
      }
      if (!PRODUCT_IMAGE_TYPES.includes(request.get("content-type") ?? "")) {
        response.status(415).json({ error: "Choose a JPG, PNG, or WebP image." });
        return;
      }
      if (!Buffer.isBuffer(request.body)) {
        response.status(400).json({ error: "The image file could not be read." });
        return;
      }
      try {
        const imageUrl = await uploadProductImage(
          storage,
          request.body,
          request.get("content-type") ?? "",
          storageFetch,
        );
        response.status(201).json({ imageUrl });
      } catch (error) {
        if (error instanceof ImageUploadError) {
          response.status(error.status).json({ error: error.message });
          return;
        }
        response.status(502).json({ error: "The image could not be saved to storage. Check the bucket configuration." });
      }
    },
  );

  return router;
}
