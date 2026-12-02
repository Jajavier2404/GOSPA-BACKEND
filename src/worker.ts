import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";
import { createServer } from "node:http";
import express from "express";
import { createApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { NeonCatalogDatabase } from "./database.ts";
import { PostgresAdminSessions, PostgresLoginThrottle } from "./auth/postgres.ts";
import type { PasswordVerifier } from "./auth/password.ts";
import { PostgresProductStore } from "./products/postgres-store.ts";

export { PasswordVerifier } from "./auth/password-object.ts";

/**
 * The Cloudflare Worker entry point.
 *
 * The API keeps its Express application and every one of its rules. Only the
 * database driver and the state that must survive between requests change:
 * the catalog, the sessions, and the sign-in attempts all live in Postgres,
 * because a Worker runs many instances that share nothing but the database.
 *
 * The password check moves to a Durable Object. Verifying the scrypt hash
 * costs about 30 ms of CPU and the Workers Free plan allows 10 ms per
 * request, so the request that receives the password stays cheap and the
 * check happens where there is CPU to spare.
 *
 * The configuration comes from the Worker variables and secrets, so nothing
 * private ever reaches the browser.
 */
const PORT = 8787;

type Application = ReturnType<typeof createApp>;

let application: Application | undefined;
let failure: Error | undefined;

/**
 * The application is built with the first request, not while the Worker
 * starts.
 *
 * The deployment has to be able to upload the Worker without the secrets at
 * hand: the secrets live in the account and only the Worker reads them at
 * runtime, so the configuration cannot be read while the module is loaded.
 */
function readApplication(): Application {
  if (application) return application;
  if (!failure) {
    try {
      const config = readConfig(readEnvironment());
      if (!config.databaseUrl) {
        throw new Error("DATABASE_URL must be configured: the catalog lives in Postgres.");
      }
      const database = new NeonCatalogDatabase(config.databaseUrl);
      application = createApplication(config, database);
    } catch (error) {
      failure = error instanceof Error ? error : new Error("The Worker could not start.");
      console.error("The Worker could not start:", failure.message);
    }
  }
  if (failure) throw failure;
  if (!application) throw new Error("The Worker could not start.");
  return application;
}

const server = createServer((request, response) => {
  try {
    readApplication()(request, response);
  } catch (error) {
    console.error("Request failed:", error instanceof Error ? error.message : "Unknown error");
    response.statusCode = 500;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ error: "The API is not configured yet." }));
  }
});
server.listen(PORT);

export default httpServerHandler({ port: PORT });

function createApplication(config: ReturnType<typeof readConfig>, database: NeonCatalogDatabase): Application {
  return createApp({
    store: new PostgresProductStore(database),
    config,
    sessions: new PostgresAdminSessions(database, config.sessionSecret),
    throttle: new PostgresLoginThrottle(database),
    passwordVerifier: createPasswordVerifier(env as unknown as WorkerBindings),
  });
}

interface WorkerBindings {
  PASSWORD_VERIFIER: DurableObjectNamespace;
}

/**
 * The verifier that asks the Durable Object to check the password.
 *
 * The stub is taken inside the request: a Worker cannot open a Durable Object
 * while it starts, only while it handles a request.
 */
function createPasswordVerifier(bindings: WorkerBindings): PasswordVerifier {
  return {
    async verify(password: string, hash: string): Promise<boolean> {
      const namespace = bindings.PASSWORD_VERIFIER;
      const stub = namespace.get(namespace.idFromName("administrator"));
      const response = await stub.fetch("https://password-verifier/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password, hash }),
      });
      if (!response.ok) return false;
      const result = await response.json() as { valid?: unknown };
      return result.valid === true;
    },
  };
}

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
