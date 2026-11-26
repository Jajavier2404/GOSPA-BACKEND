import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import type { ProductStore } from "./products.ts";
import {
  createProduct,
  DuplicateProductSlugError,
  validateProductInput,
} from "./products.ts";
import {
  createSessionToken,
  readSessionId,
  safeEqual,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  verifyPassword,
} from "./security.ts";

export interface AppConfig {
  adminUsername: string;
  adminPasswordHash: string;
  sessionSecret: string;
  allowedOrigins: string[];
  secureCookies: boolean;
  imageStorage?: {
    projectUrl: string;
    bucket: string;
    serviceRoleKey: string;
  };
}

interface AppDependencies {
  store: ProductStore;
  config: AppConfig;
  storageFetch?: typeof fetch;
}

interface LoginAttempt {
  count: number;
  firstAttemptAt: number;
}

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;
const SESSION_COOKIE_PATH = "/api/admin";
const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;
const PRODUCT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

export function createApp({ store, config, storageFetch = fetch }: AppDependencies) {
  const app = express();
  const loginAttempts = new Map<string, LoginAttempt>();
  const sessions = new Map<string, number>();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));
  app.use((request, response, next) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    response.setHeader("Cache-Control", "no-store");

    const origin = request.get("origin");
    if (origin && config.allowedOrigins.includes(origin)) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Access-Control-Allow-Credentials", "true");
      response.setHeader("Vary", "Origin");
    }
    if (request.method === "OPTIONS") {
      response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
      response.setHeader("Access-Control-Allow-Headers", "Content-Type");
      response.status(204).end();
      return;
    }
    next();
  });

  const requireTrustedOrigin: RequestHandler = (request, response, next) => {
    const origin = request.get("origin");
    if (!origin || !config.allowedOrigins.includes(origin)) {
      response.status(403).json({ error: "Request origin is not allowed." });
      return;
    }
    next();
  };

  const requireAdmin: RequestHandler = (request, response, next) => {
    const token = readAdminCookie(request.headers.cookie ?? "");
    const sessionId = token ? readSessionId(token, config.sessionSecret) : undefined;
    const expiresAt = sessionId ? sessions.get(sessionId) : undefined;
    if (!sessionId || !expiresAt || expiresAt < Date.now()) {
      if (sessionId) sessions.delete(sessionId);
      response.status(401).json({ error: "Administrator sign-in is required." });
      return;
    }
    next();
  };

  app.get("/api/health", (_request, response) => response.json({ status: "ok" }));

  app.get("/api/products", async (_request, response, next) => {
    try {
      response.json((await store.list()).filter((product) => product.active));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/products/:slug", async (request, response, next) => {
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

  app.post("/api/admin/login", requireTrustedOrigin, (request, response) => {
    const clientKey = request.ip ?? "unknown";
    const now = Date.now();
    const current = loginAttempts.get(clientKey);
    if (current && now - current.firstAttemptAt < LOGIN_WINDOW_MS && current.count >= MAX_LOGIN_ATTEMPTS) {
      response.setHeader("Retry-After", Math.ceil((LOGIN_WINDOW_MS - (now - current.firstAttemptAt)) / 1000));
      response.status(429).json({ error: "Too many sign-in attempts. Try again later." });
      return;
    }

    const attempt = current && now - current.firstAttemptAt < LOGIN_WINDOW_MS
      ? current
      : { count: 0, firstAttemptAt: now };
    const { username, password } = request.body ?? {};
    const usernameMatches = typeof username === "string" && safeEqual(username, config.adminUsername);
    const passwordMatches = typeof password === "string" && verifyPassword(password, config.adminPasswordHash);
    if (!usernameMatches || !passwordMatches) {
      attempt.count += 1;
      loginAttempts.set(clientKey, attempt);
      pruneAttempts(loginAttempts, now);
      response.status(401).json({ error: "Invalid username or password." });
      return;
    }

    loginAttempts.delete(clientKey);
    const token = createSessionToken(config.sessionSecret);
    const sessionId = readSessionId(token, config.sessionSecret);
    if (!sessionId) {
      response.status(500).json({ error: "A secure session could not be created." });
      return;
    }
    sessions.set(sessionId, Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
    pruneSessions(sessions, now);
    response.setHeader("Set-Cookie", serializeCookie(token, config.secureCookies));
    response.json({ authenticated: true });
  });

  app.get("/api/admin/session", requireAdmin, (_request, response) => {
    response.json({ authenticated: true, username: config.adminUsername });
  });

  app.post("/api/admin/logout", requireTrustedOrigin, requireAdmin, (request, response) => {
    const token = readAdminCookie(request.headers.cookie ?? "");
    const sessionId = token ? readSessionId(token, config.sessionSecret) : undefined;
    if (sessionId) sessions.delete(sessionId);
    response.setHeader("Set-Cookie", serializeCookie("", config.secureCookies, 0));
    response.status(204).end();
  });

  app.post(
    "/api/admin/product-images",
    requireTrustedOrigin,
    requireAdmin,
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
      const extension = getImageExtension(request.body, request.get("content-type") ?? "");
      if (!extension) {
        response.status(400).json({ error: "The file contents do not match a supported image type." });
        return;
      }

      const objectPath = `catalog/${randomUUID()}.${extension}`;
      const encodedBucket = encodeURIComponent(storage.bucket);
      const encodedPath = objectPath.split("/").map(encodeURIComponent).join("/");
      const storageRoot = `${storage.projectUrl}/storage/v1/object`;
      const imageBytes = new Uint8Array(request.body.length);
      imageBytes.set(request.body);
      try {
        const uploaded = await storageFetch(`${storageRoot}/${encodedBucket}/${encodedPath}`, {
          method: "POST",
          headers: {
            apikey: storage.serviceRoleKey,
            Authorization: `Bearer ${storage.serviceRoleKey}`,
            "Content-Type": request.get("content-type") ?? "",
            "x-upsert": "false",
          },
          body: imageBytes,
          signal: AbortSignal.timeout(10_000),
        });
        if (!uploaded.ok) {
          response.status(502).json({ error: "The image could not be saved to storage. Check the bucket configuration." });
          return;
        }
      } catch {
        response.status(502).json({ error: "Image storage is temporarily unavailable. Try again." });
        return;
      }

      response.status(201).json({
        imageUrl: `${storageRoot}/public/${encodedBucket}/${encodedPath}`,
      });
    },
  );

  app.get("/api/admin/products", requireAdmin, async (_request, response, next) => {
    try {
      response.json(await store.list());
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/admin/products", requireTrustedOrigin, requireAdmin, async (request, response, next) => {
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

  app.put("/api/admin/products/:id", requireTrustedOrigin, requireAdmin, async (request, response, next) => {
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

  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    if (isPayloadTooLarge(error)) {
      response.status(413).json({ error: "Images must be 5 MB or smaller." });
      return;
    }
    if (error instanceof SyntaxError && "body" in error) {
      response.status(400).json({ error: "Request body must be valid JSON." });
      return;
    }
    console.error("Request failed:", error instanceof Error ? error.message : "Unknown error");
    response.status(500).json({ error: "The request could not be completed." });
  };
  app.use(handleError);
  return app;
}

function getImageExtension(image: Buffer, contentType: string): string | undefined {
  if (contentType === "image/png" && image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (contentType === "image/jpeg" && image.length >= 3 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff) return "jpg";
  if (contentType === "image/webp" && image.length >= 12 && image.toString("ascii", 0, 4) === "RIFF" && image.toString("ascii", 8, 12) === "WEBP") return "webp";
  return undefined;
}

function isPayloadTooLarge(error: unknown): boolean {
  return typeof error === "object" && error !== null && "status" in error && error.status === 413;
}

function readAdminCookie(header: string): string | undefined {
  return header
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${SESSION_COOKIE_NAME}=`))
    ?.slice(SESSION_COOKIE_NAME.length + 1);
}

function serializeCookie(value: string, secure: boolean, maxAge = SESSION_MAX_AGE_SECONDS): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${value}`,
    `Path=${SESSION_COOKIE_PATH}`,
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Strict",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function pruneAttempts(attempts: Map<string, LoginAttempt>, now: number): void {
  for (const [key, value] of attempts) {
    if (now - value.firstAttemptAt >= LOGIN_WINDOW_MS) attempts.delete(key);
  }
  while (attempts.size > 10_000) {
    const oldest = attempts.keys().next().value;
    if (!oldest) break;
    attempts.delete(oldest);
  }
}

function pruneSessions(sessions: Map<string, number>, now: number): void {
  for (const [sessionId, expiresAt] of sessions) {
    if (expiresAt < now) sessions.delete(sessionId);
  }
}
