import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";
import { createServer } from "node:http";
import express from "express";
import { createApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { NeonCatalogDatabase } from "./database.ts";
import { PostgresAdminSessions, PostgresLoginThrottle } from "./auth/postgres.ts";
import { PostgresProductStore } from "./products/postgres-store.ts";

/**
 * The Cloudflare Worker entry point.
 *
 * The API keeps its Express application and every one of its rules. Only the
 * database driver and the state that must survive between requests change:
 * the catalog, the sessions, and the sign-in attempts all live in Postgres,
 * because a Worker runs many instances that share nothing but the database.
 *
 * The configuration comes from the Worker variables and secrets, so nothing
 * private ever reaches the browser.
 */
const PORT = 8787;

const config = readConfig(readEnvironment());

if (!config.databaseUrl) {
  throw new Error("DATABASE_URL must be configured: the catalog lives in Postgres.");
}

const database = new NeonCatalogDatabase(config.databaseUrl);

const app = createApp({
  store: new PostgresProductStore(database),
  config,
  sessions: new PostgresAdminSessions(database, config.sessionSecret),
  throttle: new PostgresLoginThrottle(database),
});

const server = createServer(app);
server.listen(PORT);

export default httpServerHandler({ port: PORT });

/**
 * The variables and the secrets of the Worker, merged with the process
 * environment. The Worker bindings are the source of truth; the process
 * environment is the fallback for the tools that read it.
 */
function readEnvironment(): NodeJS.ProcessEnv {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(env as unknown as Record<string, unknown>)) {
    if (typeof value === "string") values[key] = value;
  }
  return { ...process.env, ...values } as NodeJS.ProcessEnv;
}
