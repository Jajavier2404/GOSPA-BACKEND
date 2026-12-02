import express, { Router } from "express";
import type { AppConfig } from "../config.ts";
import { requireAdmin, requireTrustedOrigin } from "../middleware.ts";
import type { AdminSessionStore } from "../auth/service.ts";
import {
  ImageUploadError,
  MAX_PRODUCT_IMAGE_BYTES,
  PRODUCT_IMAGE_TYPES,
  readProductImage,
  STORAGE_KEY_PREFIX,
  uploadProductImage,
} from "./storage.ts";

/**
 * The picture endpoints: the administrator upload and the address the
 * storefront uses to show a picture that lives in the private bucket.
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

  // The storefront asks here for the pictures. The bucket stays private: the
  // API reads the file with its own credentials and serves it.
  router.get("/api/images/*key", async (request, response) => {
    const storage = config.imageStorage;
    if (!storage) {
      response.status(404).json({ error: "Image storage is not configured." });
      return;
    }
    const rawKey = request.params.key;
    const key = decodeURIComponent(Array.isArray(rawKey) ? rawKey.join("/") : rawKey);
    try {
      const { bytes, contentType } = await readProductImage(storage, key, storageFetch);
      response.setHeader("Content-Type", contentType);
      response.setHeader("Cache-Control", "public, max-age=86400, immutable");
      response.send(bytes);
    } catch (error) {
      if (error instanceof ImageUploadError) {
        response.status(error.status).json({ error: error.message });
        return;
      }
      response.status(502).json({ error: "The image could not be read from storage." });
    }
  });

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
        const imageKey = await uploadProductImage(
          storage,
          request.body,
          request.get("content-type") ?? "",
          storageFetch,
        );
        response.status(201).json({ imageUrl: imageKey, prefix: STORAGE_KEY_PREFIX });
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
