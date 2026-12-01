import express from "express";
import type { AppConfig } from "./config.ts";
import { AdminSessionStore, LoginThrottle } from "./auth/service.ts";
import { createAuthRoutes } from "./auth/routes.ts";
import { createImageRoutes } from "./images/routes.ts";
import { crossOriginHeaders, errorHandler, securityHeaders } from "./middleware.ts";
import { createProductRoutes } from "./products/routes.ts";
import type { ProductStore } from "./products/store.ts";

export interface AppDependencies {
  store: ProductStore;
  config: AppConfig;
  storageFetch?: typeof fetch;
}

/**
 * The Express application. It wires the shared middleware and the three
 * feature routers: the catalog, the sign-in, and the image uploads.
 */
export function createApp({ store, config, storageFetch = fetch }: AppDependencies) {
  const app = express();
  const sessions = new AdminSessionStore(config.sessionSecret);
  const throttle = new LoginThrottle();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));
  app.use(securityHeaders());
  app.use(crossOriginHeaders(config.allowedOrigins));

  app.get("/api/health", (_request, response) => response.json({ status: "ok" }));
  app.use(createProductRoutes({ store, sessions, allowedOrigins: config.allowedOrigins }));
  app.use(createAuthRoutes({ config, sessions, throttle }));
  app.use(createImageRoutes({ config, sessions, storageFetch }));

  app.use(errorHandler());
  return app;
}
