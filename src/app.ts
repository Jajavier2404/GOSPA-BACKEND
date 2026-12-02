import express from "express";
import type { AppConfig } from "./config.ts";
import {
  MemoryAdminSessions,
  MemoryLoginThrottle,
  type AdminSessions,
  type LoginThrottle,
} from "./auth/service.ts";
import { LocalPasswordVerifier, type PasswordVerifier } from "./auth/password.ts";
import { createAuthRoutes } from "./auth/routes.ts";
import { createImageRoutes } from "./images/routes.ts";
import { crossOriginHeaders, errorHandler, securityHeaders } from "./middleware.ts";
import { createProductRoutes } from "./products/routes.ts";
import type { ProductStore } from "./products/store.ts";

export interface AppDependencies {
  store: ProductStore;
  config: AppConfig;
  sessions?: AdminSessions;
  throttle?: LoginThrottle;
  passwordVerifier?: PasswordVerifier;
  storageFetch?: typeof fetch;
}

/**
 * The Express application. It wires the shared middleware and the three
 * feature routers: the catalog, the sign-in, and the image uploads.
 *
 * The sessions, the rate limiter, and the password check are injected by the
 * runtime that owns them. A single process keeps them in memory and verifies
 * the password in place; a deployment with many instances shares them through
 * Postgres and moves the password check to a Durable Object.
 */
export function createApp({
  store,
  config,
  sessions,
  throttle,
  passwordVerifier,
  storageFetch = fetch,
}: AppDependencies) {
  const app = express();
  const adminSessions = sessions ?? new MemoryAdminSessions(config.sessionSecret);
  const loginThrottle = throttle ?? new MemoryLoginThrottle();
  const adminPassword = passwordVerifier ?? new LocalPasswordVerifier();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));
  app.use(securityHeaders());
  app.use(crossOriginHeaders(config.allowedOrigins));

  app.get("/api/health", (_request, response) => response.json({ status: "ok" }));
  app.use(createProductRoutes({ store, sessions: adminSessions, allowedOrigins: config.allowedOrigins }));
  app.use(createAuthRoutes({ config, sessions: adminSessions, throttle: loginThrottle, passwordVerifier: adminPassword }));
  app.use(createImageRoutes({ config, sessions: adminSessions, storageFetch }));

  app.use(errorHandler());
  return app;
}
