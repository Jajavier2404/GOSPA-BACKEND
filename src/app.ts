import express from "express";
import type { AppConfig } from "./config.ts";
import {
  MemoryAdminSessions,
  MemoryLoginThrottle,
  type AdminSessions,
  type LoginThrottle,
} from "./auth/service.ts";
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
  storageFetch?: typeof fetch;
}

/**
 * The Express application. It wires the shared middleware and the three
 * feature routers: the catalog, the sign-in, and the image uploads.
 *
 * The sessions and the rate limiter are injected by the runtime that owns
 * them. A single process keeps them in memory; a deployment with many
 * instances shares them through Postgres.
 */
export function createApp({
  store,
  config,
  sessions,
  throttle,
  storageFetch = fetch,
}: AppDependencies) {
  const app = express();
  const adminSessions = sessions ?? new MemoryAdminSessions(config.sessionSecret);
  const loginThrottle = throttle ?? new MemoryLoginThrottle();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));
  app.use(securityHeaders());
  app.use(crossOriginHeaders(config.allowedOrigins));

  app.get("/api/health", (_request, response) => response.json({ status: "ok" }));
  app.use(createProductRoutes({ store, sessions: adminSessions, allowedOrigins: config.allowedOrigins }));
  app.use(createAuthRoutes({ config, sessions: adminSessions, throttle: loginThrottle }));
  app.use(createImageRoutes({ config, sessions: adminSessions, storageFetch }));

  app.use(errorHandler());
  return app;
}
