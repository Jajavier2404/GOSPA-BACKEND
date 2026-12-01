import express from "express";
import type { ProductStore } from "./catalog/product-store.ts";
import type { AppConfig } from "./config/runtime-config.ts";
import { AdminSessionStore } from "./http/admin-session.ts";
import { LoginThrottle } from "./http/login-throttle.ts";
import { crossOriginHeaders, errorHandler, securityHeaders } from "./http/middleware.ts";
import { createAdminAuthRouter } from "./http/routes/admin-auth.ts";
import { createAdminCatalogRouter } from "./http/routes/admin-catalog.ts";
import { createAdminImagesRouter } from "./http/routes/admin-images.ts";
import { createCatalogRouter } from "./http/routes/catalog.ts";
import { createHealthRouter } from "./http/routes/health.ts";

export interface AppDependencies {
  store: ProductStore;
  config: AppConfig;
  storageFetch?: typeof fetch;
}

/**
 * Composition root. It wires the catalog port, the HTTP middleware, and the
 * route modules into a single Express application.
 */
export function createApp({ store, config, storageFetch = fetch }: AppDependencies) {
  const app = express();
  const sessions = new AdminSessionStore(config.sessionSecret);
  const throttle = new LoginThrottle();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));
  app.use(securityHeaders());
  app.use(crossOriginHeaders(config.allowedOrigins));

  app.use(createHealthRouter());
  app.use(createCatalogRouter(store));
  app.use(createAdminAuthRouter({ config, sessions, throttle }));
  app.use(createAdminCatalogRouter({ store, sessions, allowedOrigins: config.allowedOrigins }));
  app.use(createAdminImagesRouter({ config, sessions, storageFetch }));

  app.use(errorHandler());
  return app;
}
